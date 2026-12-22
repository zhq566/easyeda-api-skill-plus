#!/usr/bin/env node
// Offline module-grouping layout planner for an EasyEDA schematic page.
//
// Never talks to the bridge. It reads a geometry dump produced by
// `scripts/snippets/sch-geometry-dump.js`, splits the page into rigid "atoms"
// (a part plus the wires/flags that touch only it), assigns each atom to a
// functional module, shelf-packs the atoms inside a module frame, and emits
// per-part / per-flag / per-wire absolute target coordinates.
//
// Why atoms: you cannot move a part without moving the wires that terminate on
// its pins, or you get dangling pins. An atom is the smallest set of primitives
// that may be translated together with zero electrical change. Decompose first,
// translate second — never touch individual wires inside an atom.
//
// Usage:
//   node scripts/sch-layout-plan.mjs geom.json modules.json > plan.json
//   node scripts/sch-layout-plan.mjs geom.json modules.json --page 1655x1170 --grid 5
//
// modules.json:
//   {
//     "frames": { "M1_INPUT": { "x": 50, "y": 55, "w": 340, "h": 300 }, ... },
//     "titles": { "M1_INPUT": "① input protection", ... },
//     "designators": { "M1_INPUT": ["J1","F1"], "M2_BUCK": ["U4","L1"], ... },
//     "flagNets": { "<flagPrimitiveId>": "GND", ... },   // optional, flags inherit otherwise
//     "textHome": { "<textPrimitiveId>": "M5_IGN", ... } // optional
//   }
//
// Output plan.json:
//   { page, frames, titles[], modules: { M: { parts:[{id,des,x,y}],
//     flags:[{id,net,x,y}], wires:[{id,net,line:[...]}] } }, notes[],
//   checks: { collisions, overflow, unknownDesignators, orphanAtoms } }
//
// Apply the result with `snippets/sch-place-and-wire.js` style batching, then
// verify with `scripts/sch-geometry-audit.mjs --baseline golden.json`.

import fs from 'node:fs';

const args = process.argv.slice(2);
const pos = args.filter((a) => !a.startsWith('--') && !args.some((b, i) => b.startsWith('--') && args[i + 1] === a));
const flag = (n, d) => (args.includes('--' + n) ? args[args.indexOf('--' + n) + 1] : d);
if (pos.length < 2) {
  console.error('usage: sch-layout-plan.mjs <geom.json> <modules.json> [--out plan.json] [--page 1655x1170] [--grid 5] [--gap-x 34] [--gap-y 40] [--pad 22] [--title-h 40]');
  process.exit(2);
}

const G = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
const M = JSON.parse(fs.readFileSync(pos[1], 'utf8'));

const GRID = Number(flag('grid', 5));
const GAPX = Number(flag('gap-x', 34));
const GAPY = Number(flag('gap-y', 40));
const PAD = Number(flag('pad', 22));
const TITLE_H = Number(flag('title-h', 40));
const [PW, PH] = String(flag('page', '1655x1170')).split('x').map(Number);

// ---------------------------------------------------------------- inventory
// `sch-geometry-dump.js` already splits symbols from flags; older dumps do not.
const parts = G.parts || [];
const flags = G.flags && G.flags.length ? G.flags : parts.filter((p) => !p.des && p.net);
const realParts = parts.filter((p) => p.des);
const wires = G.wires || [];
const texts = G.texts || [];

const partByDes = new Map(realParts.map((p) => [p.des, p]));
const wireById = new Map(wires.map((w) => [w.id, w]));
const flagById = new Map(flags.map((f) => [f.id, f]));

// ---------------------------------------------------------------- module map
const modOf = new Map();
for (const [m, list] of Object.entries(M.designators || {})) for (const d of list) modOf.set(d, m);

const unknown = realParts.filter((p) => !modOf.has(p.des)).map((p) => p.des);

// ---------------------------------------------------------------- atoms
// Union-find over: part nodes, flag nodes, and wire-to-endpoint contacts.
// Two primitives belong to the same atom when a wire endpoint lands on a pin or
// on a flag anchor, or when two wires share an endpoint.
const R = (v) => Math.round(v * 1000) / 1000;
const ptKey = (x, y) => `${R(x)},${R(y)}`;

const parent = new Map();
const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };

for (const p of realParts) parent.set('P:' + p.des, 'P:' + p.des);
for (const f of flags) parent.set('F:' + f.id, 'F:' + f.id);

// Every pin / flag anchor that sits on a point -> node keys at that point.
const ptIdx = new Map();
const addPt = (x, y, k) => {
  const key = ptKey(x, y);
  if (!ptIdx.has(key)) ptIdx.set(key, []);
  ptIdx.get(key).push(k);
};
for (const p of realParts) for (const q of p.pins || []) addPt(q.x, q.y, 'P:' + p.des);
for (const f of flags) addPt(f.x, f.y, 'F:' + f.id);

// A wire joins every node sitting on any of its vertices, AND every node that
// sits anywhere along one of its segments (a stub endpoint landing mid-wire).
const segs = [];
for (const w of wires) {
  const L = w.line || [];
  for (let i = 0; i + 3 < L.length; i += 2) segs.push({ wid: w.id, x1: L[i], y1: L[i + 1], x2: L[i + 2], y2: L[i + 3] });
}

const onSeg = (px, py, s) => {
  const x1 = R(s.x1), y1 = R(s.y1), x2 = R(s.x2), y2 = R(s.y2);
  px = R(px); py = R(py);
  if (x1 === x2) return px === x1 && py >= Math.min(y1, y2) && py <= Math.max(y1, y2);
  if (y1 === y2) return py === y1 && px >= Math.min(x1, x2) && px <= Math.max(x1, x2);
  return false;
};

const wireNodes = new Map();
for (const w of wires) {
  const L = w.line || [];
  const keys = new Set();
  for (let i = 0; i + 1 < L.length; i += 2) {
    for (const k of ptIdx.get(ptKey(L[i], L[i + 1])) || []) keys.add(k);
  }
  for (const [k, list] of ptIdx) {
    const [sx, sy] = k.split(',').map(Number);
    if (segs.some((s) => s.wid === w.id && onSeg(sx, sy, s))) for (const nk of list) keys.add(nk);
  }
  const arr = [...keys];
  wireNodes.set(w.id, arr);
  for (let i = 1; i < arr.length; i++) uni(arr[0], arr[i]);
}

// wires that meet each other at a shared vertex also merge their atoms
const vertexOwner = new Map();
for (const w of wires) {
  const L = w.line || [];
  for (let i = 0; i + 1 < L.length; i += 2) {
    const k = ptKey(L[i], L[i + 1]);
    if (!vertexOwner.has(k)) vertexOwner.set(k, []);
    vertexOwner.get(k).push(w.id);
  }
}
for (const [, ids] of vertexOwner) {
  // only merge owned atoms; wires with no node owner stay unattached
  const owned = ids.filter((id) => (wireNodes.get(id) || []).length);
  for (let i = 1; i < owned.length; i++) uni(wireNodes.get(owned[0])[0], wireNodes.get(owned[i])[0]);
}

// build atoms
const atoms = new Map();
const touch = (k) => {
  if (!parent.has(k)) parent.set(k, k);
  const r = find(k);
  if (!atoms.has(r)) atoms.set(r, { root: r, parts: [], flags: [], wires: [], bbox: null });
  return atoms.get(r);
};
for (const p of realParts) touch('P:' + p.des).parts.push(p.des);
for (const f of flags) touch('F:' + f.id).flags.push(f);
for (const w of wires) {
  const arr = wireNodes.get(w.id) || [];
  if (arr.length) touch(arr[0]).wires.push(w.id);
}

const bboxOf = (a) => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const add = (x, y) => { x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); };
  for (const d of a.parts) for (const q of partByDes.get(d).pins || []) add(q.x, q.y);
  for (const f of a.flags) add(f.x, f.y);
  for (const id of a.wires) {
    const L = wireById.get(id).line || [];
    for (let i = 0; i + 1 < L.length; i += 2) add(L[i], L[i + 1]);
  }
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
};

const atomList = [...atoms.values()];
for (const a of atomList) a.bbox = bboxOf(a);

// an atom must belong to exactly one module; a multi-module atom cannot be moved
const multiModule = [];
const atomMod = new Map();
for (const a of atomList) {
  const mods = new Set(a.parts.map((d) => modOf.get(d)).filter(Boolean));
  if (mods.size > 1) multiModule.push({ parts: a.parts, modules: [...mods] });
  atomMod.set(a, [...mods][0] || null);
}
const orphanAtoms = atomList.filter((a) => atomMod.get(a) === null).map((a) => ({ parts: a.parts, flags: a.flags.length, wires: a.wires.length }));

// ---------------------------------------------------------------- shelf pack
const snap = (v) => Math.round(v / GRID) * GRID;

function pack(items, w, h) {
  const sorted = [...items].sort((a, b) => (b.bbox.h - a.bbox.h) || (b.bbox.w - a.bbox.w));
  let cx = PAD, sy = TITLE_H, sh = 0, right = PAD;
  const placed = [];
  for (const it of sorted) {
    const iw = it.bbox.w, ih = it.bbox.h;
    if (cx > PAD && cx + iw > w - PAD) { sy += sh + GAPY; cx = PAD; sh = 0; }
    placed.push({ it, tx: cx, ty: sy });
    cx += iw + GAPX;
    right = Math.max(right, cx - GAPX);
    sh = Math.max(sh, ih);
  }
  return { placed, bottom: sy + sh, right, overflowW: right > w - PAD, overflowH: sy + sh > h - PAD };
}

const plan = {
  page: { w: PW, h: PH },
  frames: {},
  titles: [],
  modules: {},
  notes: [],
  checks: { collisions: [], overflow: [], unknownDesignators: unknown, multiModuleAtoms: multiModule, orphanAtoms }
};

const byModule = new Map();
for (const a of atomList) {
  const m = atomMod.get(a);
  if (!m) continue;
  if (!byModule.has(m)) byModule.set(m, []);
  byModule.get(m).push(a);
}

const allBoxes = [];

for (const [m, frame] of Object.entries(M.frames || {})) {
  const res = pack(byModule.get(m) || [], frame.w, frame.h);
  if (res.overflowW) plan.checks.overflow.push({ module: m, kind: 'width', need: res.right, have: frame.w - PAD });
  if (res.overflowH) plan.checks.overflow.push({ module: m, kind: 'height', need: res.bottom, have: frame.h - PAD });

  const fx1 = frame.x, fy1 = frame.y, fx2 = frame.x + frame.w, fy2 = frame.y + frame.h;
  plan.frames[m] = { x1: fx1, y1: fy1, x2: fx2, y2: fy2, w: frame.w, h: frame.h };
  allBoxes.push({ name: m, x1: fx1, y1: fy1, x2: fx2, y2: fy2 });

  const rec = { parts: [], flags: [], wires: [] };
  for (const pl of res.placed) {
    const a = pl.it;
    const dx = snap(fx1 + pl.tx - a.bbox.x1);
    const dy = snap(fy1 + pl.ty - a.bbox.y1);
    for (const d of a.parts) {
      const p = partByDes.get(d);
      rec.parts.push({ id: p.id, des: d, x: p.x + dx, y: p.y + dy });
    }
    for (const f of a.flags) {
      rec.flags.push({ id: f.id, net: (M.flagNets && M.flagNets[f.id]) || f.net || null, x: f.x + dx, y: f.y + dy, name: f.name || null });
    }
    for (const id of a.wires) {
      const w = wireById.get(id);
      rec.wires.push({ id, net: w.net || null, line: (w.line || []).map((v, i) => v + (i % 2 === 0 ? dx : dy)) });
    }
  }
  plan.modules[m] = rec;
  if (M.titles && M.titles[m]) plan.titles.push({ m, x: fx1 + 12, y: fy1 + 30, txt: M.titles[m] });
}

// notes: keep explanatory text inside its module frame, stacked from the bottom
if (M.textHome) {
  const perMod = {};
  for (const t of texts) {
    const m = M.textHome[t.id];
    if (m) (perMod[m] = perMod[m] || []).push(t);
  }
  for (const [m, list] of Object.entries(perMod)) {
    const f = plan.frames[m];
    if (!f) continue;
    list.forEach((t, i) => plan.notes.push({ id: t.id, txt: t.txt, x: f.x1 + 14, y: f.y2 - 18 - i * 16 }));
  }
}

// ---------------------------------------------------------------- collision check
for (let i = 0; i < allBoxes.length; i++) {
  for (let j = i + 1; j < allBoxes.length; j++) {
    const a = allBoxes[i], b = allBoxes[j];
    if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) {
      plan.checks.collisions.push({ a: a.name, b: b.name });
    }
  }
  const a = allBoxes[i];
  if (a.x1 < 0 || a.y1 < 0 || a.x2 > PW || a.y2 > PH) {
    plan.checks.overflow.push({ module: a.name, kind: 'page' });
  }
}

// Prefer `--out`: shell redirection (`> plan.json`) can smuggle the stderr stats
// line into the file and break `sch-layout-apply.mjs`'s JSON.parse.
const OUT = flag('out', null);
const json = JSON.stringify(plan, null, 2) + '\n';
if (OUT) {
  fs.writeFileSync(OUT, json);
  process.stderr.write(`plan written to ${OUT}\n`);
} else {
  process.stdout.write(json);
}
process.stderr.write(
  `atoms ${atomList.length} | modules ${Object.keys(plan.modules).length} | ` +
  `collisions ${plan.checks.collisions.length} | overflow ${plan.checks.overflow.length} | ` +
  `unknown ${unknown.length} | multiModuleAtoms ${multiModule.length} | orphanAtoms ${orphanAtoms.length}\n`
);
if (plan.checks.collisions.length || plan.checks.overflow.length || multiModule.length) process.exit(1);
