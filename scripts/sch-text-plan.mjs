#!/usr/bin/env node
// sch-text-plan.mjs — plan collision-free homes for FREE TEXT primitives (schematic).
//
// WHY THIS EXISTS
//   Module titles (`④ 主控 STM32F103C8T6`) and annotation notes (`K_SNS：4252±5%`) are
//   `sch_PrimitiveText` objects, so neither sch-collision-check.js (parts) nor
//   sch-label-check.js (attributes) ever inspects them. On a dense sheet they end up
//   sitting on top of symbols and nobody notices, because every other checker reports 0.
//
// THE ALIGNMENT TRAP (measured, undocumented)
//   ESCH_PrimitiveTextAlignMode encodes an x-class and a y-class in one value:
//       1,2,3 = LEFT_TOP / LEFT_MIDDLE / LEFT_BOTTOM      column = floor((a-1)/3) = 0
//       4,5,6 = CENTER_TOP / CENTER / CENTER_BOTTOM       column = 1
//       7,8,9 = RIGHT_TOP / RIGHT_MIDDLE / RIGHT_BOTTOM   column = 2
//       row = (a-1) % 3      0 = top, 1 = middle, 2 = bottom
//   So the COLUMN is the quotient and the ROW is the remainder — swapping them silently
//   reports every left-aligned note as centred.
//   A title authored at `x = frame.x1 + 12` but carrying alignMode 5 renders CENTRED on
//   that x, so half of it hangs outside the frame. Measured proof on the real page: the
//   sheet margin is 50, yet zoomToAllPrimitives().left was -53.02 — title ink at x < 0.
//   => everything this tool moves is re-anchored to alignMode 2 (LEFT_MIDDLE), where the
//      plan's `x` is the left edge and `y` is the vertical centre.
//
// GEOMETRY FACTS RELIED ON
//   * frames come from rects[].render, never from the stored TopLeftY (that one is mirrored)
//   * render Y grows DOWNWARD on this page: the six titles are authored 35 units inside the
//     y1 edge of their frames, which is the reading position "top of the module"
//   * there is no text bounding-box API: width = sum(charEm)*fs with CJK 1.00em / ASCII
//     0.55em, height = lines * fs * 1.02 (line-height factor measured at fs 200 -> 204)
//
// ALGORITHM
//   1. titles are placed one by one, hugging the y1 edge of their own frame, pushed away
//      from that edge only as far as necessary
//   2. notes are CLUSTERED by authored column first (the three K_SNS notes were one visual
//      block; scattering them across the frame is worse than moving them as a block), then
//      each cluster is placed whole, preserving every member's relative offset
//   3. clearance is graded 8 -> 4 -> 2 -> 0. Some frames are fitted so tightly that a
//      22-point title has only ~24 units of band; demanding 8 everywhere would declare a
//      fixable page unfixable. A slot that does not overlap is still valid, and `clear`
//      records how tight it is.
//
// USAGE
//   node scripts/sch-text-plan.mjs geom.json text-audit.json --out plan-texts.json
//   node scripts/sch-text-plan.mjs geom.json text-audit.json --out plan-texts.json \
//        --emit-snippet scripts/snippets/gen/text-home.js
//   node scripts/eda-exec.mjs scripts/snippets/gen/text-home.js --out apply.json --unwrap
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const geomPath = args[0], auditPath = args[1];
if (!geomPath || !auditPath) {
  console.error('usage: node scripts/sch-text-plan.mjs geom.json text-audit.json --out plan.json [--emit-snippet f.js]');
  process.exit(2);
}
const geom = JSON.parse(fs.readFileSync(geomPath, 'utf8'));
const aud = JSON.parse(fs.readFileSync(auditPath, 'utf8'));

const INSET = 12;
const CLEARS = [8, 4, 2, 0];
const SAFE_W = 1.06;
const TITLE_FS = 18;
const STEP = 6;
const LH = 1.02;
const CLUSTER_DX = 12;   // same authored column
const CLUSTER_DY = 80;   // same visual block

const R = (v) => Math.round(v * 10) / 10;
const charW = (cp) => cp > 0x2e80 ? 1.0 : 0.55;
const lineW = (s, fs) => { let w = 0; for (const ch of s) w += charW(ch.codePointAt(0)); return w * fs; };
function metrics(str, fs) {
  const lines = String(str == null ? '' : str).split('\n');
  let w = 0; for (const l of lines) w = Math.max(w, lineW(l, fs));
  return { w: w * SAFE_W, h: lines.length * fs * LH };
}
// alignMode -> ink box (render space, y grows down)
function inkBox(x, y, w, h, align) {
  const a = (align === null || align === undefined) ? 3 : align;
  const col = Math.floor((a - 1) / 3);   // 0 left, 1 centre, 2 right
  const row = (a - 1) % 3;               // 0 top, 1 middle, 2 bottom
  let x1 = x; if (col === 1) x1 = x - w / 2; else if (col === 2) x1 = x - w;
  let y1 = y - h / 2; if (row === 0) y1 = y - h; else if (row === 2) y1 = y;
  return [x1, y1, x1 + w, y1 + h];
}
const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const union = (bs) => bs.reduce((u, b) => [
  Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])
], [Infinity, Infinity, -Infinity, -Infinity]);

// ------------------------------------------------------------------ frames
const frames = (geom.rects || []).filter((r) => r.render).map((r) => ({
  id: r.id, x1: r.render.x1, y1: r.render.y1, x2: r.render.x2, y2: r.render.y2,
  w: r.render.x2 - r.render.x1, h: r.render.y2 - r.render.y1
}));
if (!frames.length) { console.error('no frames: geom.rects[].render missing — run sch-geometry-dump.js'); process.exit(1); }

// ------------------------------------------------------------------ occupancy
const occ = [];
for (const p of geom.parts || []) {
  let x1 = p.x, x2 = p.x, y1 = p.y, y2 = p.y;
  for (const q of p.pins || []) { x1 = Math.min(x1, q.x); x2 = Math.max(x2, q.x); y1 = Math.min(y1, q.y); y2 = Math.max(y2, q.y); }
  occ.push({ k: 'part:' + (p.des || p.id), b: [x1 - 6, y1 - 6, x2 + 6, y2 + 6] });
}
for (const f of geom.flags || []) occ.push({ k: 'flag:' + f.net, b: [f.x - 14, f.y - 14, f.x + 14, f.y + 14] });
for (const w of geom.wires || []) {
  const line = w.line || [];
  const segs = Array.isArray(line[0]) ? line : [line];
  for (const s of segs) {
    if (!Array.isArray(s) || s.length < 4) continue;
    occ.push({ k: 'wire:' + (w.net || ''), b: [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])] });
  }
}

// ------------------------------------------------------------------ texts
const texts = (aud.texts || []).map((t) => {
  const m = metrics(t.text, t.fs);
  return {
    id: t.id, text: t.text, fs: t.fs, align: t.align, ax: t.x, ay: t.y,
    w: m.w, h: m.h, kind: (t.fs || 0) >= TITLE_FS ? 'title' : 'note',
    box: inkBox(t.x, t.y, m.w, m.h, t.align)
  };
});

function pickFrame(t) {
  for (const f of frames) if (t.ax >= f.x1 && t.ax <= f.x2 && t.ay >= f.y1 && t.ay <= f.y2) return f;
  let best = frames[0], bd = Infinity;
  for (const f of frames) {
    const d = Math.abs((f.x1 + f.x2) / 2 - t.ax) + Math.abs((f.y1 + f.y2) / 2 - t.ay);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

const placed = [];
function blockedBy(b, clear) {
  const e = [b[0] - clear, b[1] - clear, b[2] + clear, b[3] + clear];
  for (const o of occ) if (hit(e, o.b)) return o.k;
  for (const p of placed) if (hit(e, p.b)) return 'text:' + p.id;
  return null;
}
const insideFrame = (b, f) =>
  b[0] >= f.x1 + INSET - 0.01 && b[2] <= f.x2 - INSET + 0.01 &&
  b[1] >= f.y1 + INSET - 0.01 && b[3] <= f.y2 - INSET + 0.01;

// search a translated copy of `shape` (an ink box) inside frame f
function findSlot(f, shape, ref, prefer) {
  const w = shape[2] - shape[0], h = shape[3] - shape[1];
  const xLo = f.x1 + INSET, xHi = f.x2 - INSET - w;
  const yLo = f.y1 + INSET, yHi = f.y2 - INSET - h;
  if (xHi < xLo - 0.01 || yHi < yLo - 0.01) return { fail: 'text wider/taller than the frame interior' };
  const cands = [];
  const push = (x, y, d) => cands.push({ x, y, d });
  if (prefer === 'top') {
    // hug the y1 edge, drift away from it only as far as needed
    for (let y = yLo; y <= yHi + 0.01; y += STEP) {
      for (let x = xLo; x <= xHi + 0.01; x += STEP) push(x, y, (y - yLo) * 4 + Math.abs(x - ref[0]));
    }
    push(Math.min(Math.max(ref[0], xLo), xHi), yLo, 0);
  } else {
    const x0 = Math.min(Math.max(ref[0], xLo), xHi);
    const y0 = Math.min(Math.max(ref[1], yLo), yHi);
    for (let x = xLo; x <= xHi + 0.01; x += STEP) {
      for (let y = yLo; y <= yHi + 0.01; y += STEP) push(x, y, Math.abs(x - x0) + Math.abs(y - y0));
    }
    push(x0, y0, 0);
  }
  cands.sort((a, b) => a.d - b.d);
  for (const clear of CLEARS) {
    for (const c of cands) {
      const b = [c.x, c.y, c.x + w, c.y + h];
      if (!insideFrame(b, f)) continue;
      if (blockedBy(b, clear)) continue;
      return { f, x: c.x, y: c.y, b, clear };
    }
  }
  return { fail: 'no collision-free slot at any clearance' };
}

const plan = [], failed = [];
function commit(t, f, box, clear) {
  placed.push({ id: t.id, b: box });
  plan.push({
    id: t.id, kind: t.kind, text: t.text, frame: f.id,
    from: { x: R(t.ax), y: R(t.ay), align: t.align },
    to: { x: R(box[0]), y: R(box[1] + (box[3] - box[1]) / 2), align: 2 },
    box: box.map(R), w: R(t.w), h: R(t.h), clear
  });
}

// ---------------------------------------------------------------- 1) titles
for (const t of texts.filter((t) => t.kind === 'title').sort((a, b) => a.ay - b.ay || a.ax - b.ax)) {
  const f = pickFrame(t);
  const r = findSlot(f, t.box, [t.box[0], t.box[1]], 'top');
  if (r.fail) { failed.push({ id: t.id, kind: 'title', text: t.text, reason: r.fail }); continue; }
  commit(t, f, r.b, r.clear);
}

// ---------------------------------------------------------------- 2) notes, clustered
const notes = texts.filter((t) => t.kind === 'note');
const clusters = [];
for (const t of notes.slice().sort((a, b) => a.ay - b.ay || a.ax - b.ax)) {
  let home = null;
  for (const c of clusters) {
    if (Math.abs(c.head.ax - t.ax) <= CLUSTER_DX && Math.abs(c.head.ay - t.ay) <= CLUSTER_DY) { home = c; break; }
  }
  if (!home) { home = { head: t, items: [] }; clusters.push(home); }
  home.items.push(t);
}

for (const c of clusters) {
  const f = pickFrame(c.head);
  const bbox = union(c.items.map((t) => t.box));
  const offsets = c.items.map((t) => ({
    t, dx: t.box[0] - bbox[0], dy: t.box[1] - bbox[1]
  }));
  const r = findSlot(f, bbox, [bbox[0], bbox[1]], 'near');
  if (r.fail) {
    for (const t of c.items) failed.push({ id: t.id, kind: 'note', text: t.text, reason: r.fail });
    continue;
  }
  let worst = r.clear;
  for (const o of offsets) {
    const b = [r.x + o.dx, r.y + o.dy, r.x + o.dx + (o.t.box[2] - o.t.box[0]), r.y + o.dy + (o.t.box[3] - o.t.box[1])];
    if (!insideFrame(b, f)) worst = -1;
    commit(o.t, f, b, r.clear);
  }
  if (worst < 0) failed.push({ id: 'cluster:' + c.head.id, kind: 'note', text: c.items[0].text, reason: 'cluster member left its frame' });
}

// ---------------------------------------------------------------- report
const moves = plan.filter((p) => Math.abs(p.from.x - p.to.x) > 0.5 || Math.abs(p.from.y - p.to.y) > 0.5 || p.from.align !== 2);
console.log('frames ' + frames.length + ' | texts ' + texts.length + ' | clusters ' + clusters.length +
  ' | moves ' + moves.length + ' | failed ' + failed.length);
for (const p of plan) {
  const same = Math.abs(p.from.x - p.to.x) < 0.5 && Math.abs(p.from.y - p.to.y) < 0.5 && p.from.align === 2;
  console.log((same ? '  keep ' : '  MOVE ') + p.kind.padEnd(5) + JSON.stringify(p.text).slice(0, 40).padEnd(42) +
    ' (' + p.from.x + ',' + p.from.y + ',a' + p.from.align + ') -> (' + p.to.x + ',' + p.to.y + ',a2)' +
    '  clear=' + p.clear + ' box=' + p.box.map((v) => Math.round(v)).join(','));
}
for (const f of failed) console.log('  FAIL ' + JSON.stringify(f.text).slice(0, 40) + ' :: ' + f.reason);

const outPath = opt('--out', null);
if (outPath) fs.writeFileSync(outPath, JSON.stringify({
  frames, plan, failed,
  counts: { texts: texts.length, moves: moves.length, failed: failed.length, tightSlots: plan.filter((p) => p.clear < 8).length }
}, null, 2));

const snipPath = opt('--emit-snippet', null);
if (snipPath && moves.length) {
  const payload = moves.map((p) => ({ id: p.id, x: p.to.x, y: p.to.y }));
  const lines = [
    '// GENERATED by scripts/sch-text-plan.mjs — do not edit by hand.',
    '// Re-anchors each free text to LEFT_MIDDLE (x = left edge, y = vertical centre) and moves it',
    '// to a slot inside its own frame that is clear of parts, net flags, wires and other texts.',
    '// alignMode 5 (CENTER) -> 2 (LEFT_MIDDLE) is the actual fix: a centre-anchored title authored',
    '// at frame.x1 + 12 renders half outside its frame.',
    'var PLAN = ' + JSON.stringify(payload) + ';',
    "var ALIGN_LEFT_MIDDLE = (typeof ESCH_PrimitiveTextAlignMode !== 'undefined' && ESCH_PrimitiveTextAlignMode.LEFT_MIDDLE) || 2;",
    'var out = { applied: 0, moves: PLAN.length, after: [], err: [] };',
    'for (var i = 0; i < PLAN.length; i++) {',
    '  try {',
    '    await eda.sch_PrimitiveText.modify(PLAN[i].id, { x: PLAN[i].x, y: PLAN[i].y, alignMode: ALIGN_LEFT_MIDDLE });',
    '    out.applied++;',
    '  } catch (e) { out.err.push(PLAN[i].id + " " + String(e)); }',
    '}',
    'for (var j = 0; j < PLAN.length; j++) {',
    '  try {',
    '    var t = await eda.sch_PrimitiveText.get(PLAN[j].id);',
    '    out.after.push({ id: PLAN[j].id, x: t.getState_X(), y: t.getState_Y(), align: t.getState_AlignMode() });',
    '  } catch (e) { out.err.push("readback " + PLAN[j].id + " " + String(e)); }',
    '}',
    'return out;'
  ];
  fs.mkdirSync(snipPath.replace(/[\\/][^\\/]+$/, ''), { recursive: true });
  fs.writeFileSync(snipPath, lines.join('\n') + '\n');
  console.log('snippet -> ' + snipPath);
}
if (failed.length) process.exit(1);
