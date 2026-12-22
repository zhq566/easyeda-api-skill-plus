// sch-annot-plan.mjs — annotation repair for a finished schematic page.
//
//   node scripts/sch-annot-plan.mjs <flags.json> <texts.json> <audit.json> <tags.json> \
//        --out plan.json [--emit <dir>]
//
// Inputs are the four READ-ONLY dumps:
//   flags.json  sch-flag-context.js    every part (origin+pins), every net flag, touching wires
//   texts.json  sch-text-wire-probe.js every free text, every wire with its polyline
//   audit.json  sch-annot-audit.js     frame render boxes, contentBBox, flagOnPart, missingValue
//   tags.json   sch-nettag-probe.js    every wire's OWN attributes (the net name lives here)
//
// With --emit it also writes four bridge snippets that carry the arithmetic already done, because
// the bridge kills a call after 30 s and a snippet cannot read files.
//
// ============================ WHY EACH REPAIR EXISTS ============================
// 1. NET NAME OVER A PART. A net flag is a Component whose Designator is empty. The layout put it
//    ON the part pin and drew a 5-unit stub INTO the symbol, so the flag glyph and its net text
//    paint across the body. Fix: keep the stub's direction, lengthen it to STUB_LEN, and move the
//    flag to the far end. The pin -> wire -> flag chain never breaks.
//
// 2. SEVERAL NET NAMES ON ONE WIRE. Not net labels ("createNetLabel" is unreliable and this page
//    has none). format/schematic/wire.md shows a WIRE owns an ATTR child {key:'Name',
//    value:'28V', valueVisible:true, positionX/Y}. Every visible Name attribute paints the name
//    once, so a wire with three of them shows "28V" three times. Fix: keep exactly one per wire
//    and hide the rest. On the tiny flag stubs the flag glyph already names the net, so the wire's
//    own Name attribute is hidden outright -- it is what overlaps the component.
//
// 3. MISSING VALUES. Handled by snippets/sch-values-apply.js; the audit's missingValue list is
//    only counted here so the report can state it.
//
// 4. FRAME MUCH BIGGER THAN THE DRAWING. margins are left 8..33 / right 13..158 / top 28, but the
//    gap on the far side of the content is 178/78/178/313/365/523 -- the boxes are far too TALL
//    (and a few too wide). Fix: each frame's x1 stays, x2 shrinks to content+margin, and the box
//    hugs the content vertically. Frames in one row share a top edge so the row still reads as a
//    row. Whatever the titles need is treated as content, so no title is clipped.
//
// NOTE ON RECTANGLES: to draw [y1,y2] the modify call must pass topLeftY = -y2 (create() wants
// +y_upper, modify() wants -y_lower). Getting this wrong mirrors the whole page.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const pos = args.filter((a) => !a.startsWith('--'));
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : 'sch-annot-plan.json';
const emitIdx = args.indexOf('--emit');
const emitDir = emitIdx >= 0 ? args[emitIdx + 1] : null;

if (pos.length < 4) {
  console.error('usage: node scripts/sch-annot-plan.mjs <flags.json> <texts.json> <audit.json> <tags.json> --out plan.json [--emit dir]');
  process.exit(1);
}

const FLAGS = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
const TEXTS = JSON.parse(fs.readFileSync(pos[1], 'utf8'));
const AUDIT = JSON.parse(fs.readFileSync(pos[2], 'utf8'));
const TAGS = JSON.parse(fs.readFileSync(pos[3], 'utf8'));

const GRID = 5;
const MARGIN = 30;
const FLAG_PAD = 12;
const STUB_LEN = 32;
const TITLE_FS = 26;
const TITLE_FS_NEW = 22;

// The old headings carried the designator roll call on the same line, which painted far wider than
// the box. Keep the module name; every designator is already labelled on its own symbol.
const TITLE_NEW = {
  '786ed25b418db708': '① 28V 输入与保护',
  '4c8beac04af4c238': '② BUCK 降压 28V→5V（U4）',
  '182b3a2a7bb68b2a': '③ LDO 5V→3.3V（U5）',
  '27982d7309740a7c': '④ 主控 STM32F103C8T6',
  'dec7e2b93ff724ba': '⑤ 点火驱动 / 电流检测（U1）',
  'ba6082c43e39245a': '⑥ 输出·调试·指示'
};

const snapUp = (v) => Math.ceil(v / GRID) * GRID;
const snapDown = (v) => Math.floor(v / GRID) * GRID;
const R = (v) => Math.round(v * 10) / 10;
const key = (x, y) => x + ',' + y;

// ---------------------------------------------------------------- helpers
const parts = FLAGS.parts || [];
const flagList = FLAGS.flags || [];
const wires = TEXTS.wires || [];
const texts = TEXTS.texts || [];
const frames = AUDIT.frames || [];

const partAt = new Map();
for (const p of parts) partAt.set(p.des, p.at);

// rough painted width: CJK is ~1.0em, everything else ~0.55em
function textWidth(s, fs) {
  let w = 0;
  const str = String(s || '');
  for (const ch of str) w += (ch.codePointAt(0) > 0x2e80 ? 1.0 : 0.55) * fs;
  return w;
}
function textLines(s) { return String(s || '').split('\n').length; }

// part body extent from its pin bbox, grown a little because the body is drawn beyond the pins
const partBox = new Map();
for (const p of parts) {
  let x1 = p.at[0], y1 = p.at[1], x2 = p.at[0], y2 = p.at[1];
  for (const pin of p.pins || []) {
    x1 = Math.min(x1, pin[0]); x2 = Math.max(x2, pin[0]);
    y1 = Math.min(y1, pin[1]); y2 = Math.max(y2, pin[1]);
  }
  if (x2 - x1 < 20) { x1 -= 10; x2 += 10; }
  if (y2 - y1 < 20) { y1 -= 10; y2 += 10; }
  partBox.set(p.des, { x1, y1, x2, y2, at: p.at });
}

const indexOfWire = new Map();
for (const w of wires) indexOfWire.set(w.id, w);

const plan = { frames: [], flags: [], stubs: [], tagHide: [], tagMove: [], wires: [], texts: [], notes: [] };

// ---------------------------------------------------------------- 4. frames
// Title right edge, measured on the SHORTENED text (the old roll-call line is not what will be
// drawn any more). This is the only thing allowed to widen a frame beyond its content.
const titleEnd = new Map();      // frame index -> right edge required by the new title
for (const f of frames) {
  const [fx1, fy1, fx2, fy2] = f.render;
  let end = fx1;
  for (const t of texts) {
    if ((t.fs || 0) < TITLE_FS) continue;
    // both edges: the two rows share their x ranges, so an x-only test lets row B's heading
    // widen a row A frame (and vice versa)
    if (t.x < fx1 || t.x > fx2 || t.y < fy1 || t.y > fy2) continue;
    const nw = TITLE_NEW[t.id];
    end = Math.max(end, t.x + textWidth(nw || t.content, nw ? TITLE_FS_NEW : t.fs));
  }
  titleEnd.set(f.index, end);
}

// ---------------------------------------------------------------- 1. flag moves
// Only flags the audit says are ON a part. Direction = away from the part body, which is the
// direction the existing mini stub already uses.
const onPart = new Map();
for (const r of AUDIT.flagOnPart || []) onPart.set(`${r.net}@${r.flagAt[0]},${r.flagAt[1]}`, r);

const flagNew = new Map();
for (const g of flagList) {
  const hit = onPart.get(`${g.net}@${g.at[0]},${g.at[1]}`);
  if (!hit) continue;

  const near = g.nearestPin || null;
  const pin = near ? near.at : g.at;
  const body = near ? partBox.get(near.des) : null;

  let dx = g.at[0] - pin[0], dy = g.at[1] - pin[1];
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
    const cy = body ? (body.y1 + body.y2) / 2 : pin[1];
    const cx = body ? (body.x1 + body.x2) / 2 : pin[0];
    if (Math.abs(pin[1] - cy) >= Math.abs(pin[0] - cx)) { dy = pin[1] >= cy ? 1 : -1; dx = 0; }
    else { dx = pin[0] >= cx ? 1 : -1; dy = 0; }
  }
  if (Math.abs(dx) >= Math.abs(dy)) { dx = Math.sign(dx) || 1; dy = 0; }
  else { dx = 0; dy = Math.sign(dy) || 1; }

  const to = [pin[0] + dx * STUB_LEN, pin[1] + dy * STUB_LEN];
  plan.flags.push({ id: g.id, net: g.net, part: hit.part, from: g.at, pin, to });
  flagNew.set(g.id, to);

  // the stub wire that carried the flag out of the body: same net, 2 points, one end on the pin
  let stub = null;
  for (const w of wires) {
    if (w.net !== g.net || !w.line || w.line.length !== 4) continue;
    const a = [w.line[0], w.line[1]], b = [w.line[2], w.line[3]];
    const same = (p, q) => p[0] === q[0] && p[1] === q[1];
    const near5 = (p, q) => Math.abs(p[0] - q[0]) <= 5 && Math.abs(p[1] - q[1]) <= 5;
    if (same(a, pin) && near5(b, g.at)) { stub = { w, order: 'ab' }; break; }
    if (same(b, pin) && near5(a, g.at)) { stub = { w, order: 'ba' }; break; }
  }
  if (stub) {
    const flat = stub.order === 'ab'
      ? [pin[0], pin[1], to[0], to[1]]
      : [to[0], to[1], pin[0], pin[1]];
    plan.stubs.push({ id: stub.w.id, net: g.net, from: stub.w.line, to: flat });
  } else {
    plan.notes.push(`flag ${g.net}@${g.at}: no stub wire found, flag moved but not re-anchored`);
  }
}

// ---------------------------------------------------------------- 2. net name tags
// tags.json gives every wire's own attributes; a visible key "Name" is one painted net name.
const KEEP = {
  // wire id -> { id: attribute to keep, pos: where to put it }
  'd1ab16b2dc4d57d6': { id: 'ce76931e9486518f', pos: [1130, 660] },   // 28V, 3 copies
  '79d5c827ec63248e': { id: 'c3d99efe597d13d5', pos: [912, 595] },     // EN_SW, 2 copies
  'e40ecc0997913abe': { id: 'a9de8a6b75a76150', pos: [1175, 585] }     // VOUT, 5 copies
};

const stubIds = new Set(plan.stubs.map((s) => s.id));

for (const w of TAGS.wireAttrs || []) {
  const names = (w.attrs || []).filter((a) => a.key === 'Name' && a.valueVisible);
  if (!names.length) continue;

  if (stubIds.has(w.wire)) {
    // the flag glyph already names the net here; the wire tag is the thing sitting on the part
    for (const a of names) plan.tagHide.push({ id: a.id, net: w.net, why: 'flag stub' });
    continue;
  }
  if (names.length < 2) continue;

  const keep = KEEP[w.wire];
  if (!keep) {
    plan.notes.push(`wire ${w.id || w.wire} (${w.net}): ${names.length} name tags, no KEEP entry, left alone`);
    continue;
  }
  for (const a of names) {
    if (a.id === keep.id) continue;
    plan.tagHide.push({ id: a.id, net: w.net, why: 'duplicate tag' });
  }
  plan.tagMove.push({ id: keep.id, net: w.net, from: [R(names.find((a) => a.id === keep.id)?.x ?? 0), R(names.find((a) => a.id === keep.id)?.y ?? 0)], to: keep.pos });
}

// ---------------------------------------------------------------- wires
// Consecutive duplicate points are pure noise. The two entries below additionally lose a trailing
// out-and-back run: the same track is still drawn, only the doubled segment goes.
const WIRE_FIX = {
  '2413cf4eedefdc3b': [1215, 95, 1215, 125, 1215, 155],
  '821f4ba670c47e07': [790, 575, 955, 575, 975, 575]
};

function dedupe(line) {
  const out = [];
  for (let i = 0; i + 1 < line.length; i += 2) {
    const x = line[i], y = line[i + 1];
    if (out.length >= 2 && out[out.length - 2] === x && out[out.length - 1] === y) continue;
    out.push(x, y);
  }
  return out;
}

const touchedWires = new Set([...stubIds]);
for (const w of wires) {
  if (!w.line || w.line.length < 6) continue;
  if (touchedWires.has(w.id)) continue;
  const to = WIRE_FIX[w.id] || dedupe(w.line);
  const same = to.length === w.line.length && to.every((v, i) => v === w.line[i]);
  if (same) continue;
  plan.wires.push({ id: w.id, net: w.net, from: w.line, to });
}

// ---------------------------------------------------------------- titles
// Only the content and the font size change. The heading stays anchored where it is: it is the
// topmost item of its own contentBBox, so it keeps sitting MARGIN below the refitted frame top.
const titleIds = new Set(Object.keys(TITLE_NEW));
for (const t of texts) {
  if (!titleIds.has(t.id)) continue;
  plan.texts.push({ id: t.id, from: t.content, to: TITLE_NEW[t.id], fs: TITLE_FS_NEW });
}

// ---------------------------------------------------------------- frame boxes
// A moved flag belongs to a frame only if the point is inside BOTH edges of the old render box.
// (Testing x alone let frame 4's relocated GND flags stretch frame 1 and frame 2 downwards.)
function frameContent(f) {
  const [fx1, fy1, fx2, fy2] = f.render;
  let cx1 = Infinity, cy1 = Infinity, cx2 = -Infinity, cy2 = -Infinity;
  const bb = f.contentBBox;
  if (bb) { cx1 = Math.min(cx1, bb[0]); cy1 = Math.min(cy1, bb[1]); cx2 = Math.max(cx2, bb[2]); cy2 = Math.max(cy2, bb[3]); }
  for (const fl of plan.flags) {
    const [px, py] = fl.to;
    if (px < fx1 || px > fx2 || py < fy1 || py > fy2) continue;
    cy1 = Math.min(cy1, py - FLAG_PAD);
    cy2 = Math.max(cy2, py + FLAG_PAD);
  }
  const te = titleEnd.get(f.index);
  if (te && te > cx2) cx2 = te;
  return { cx1, cy1, cx2, cy2 };
}

// rows: the page is two bands of three modules. Frames in a row share their upper edge.
const rows = { a: [], b: [] };
for (const f of frames) (f.render[1] >= 350 ? rows.b : rows.a).push(f);

for (const rowKey of ['a', 'b']) {
  const list = rows[rowKey];
  if (!list.length) continue;
  const infos = list.map((f) => ({ f, c: frameContent(f) }));
  const top = snapDown(Math.min(...infos.map((i) => i.c.cy1)) - MARGIN);
  for (const { f, c } of infos) {
    const [x1, , ox2] = f.render;
    let x2 = Math.min(ox2, snapUp(c.cx2 + MARGIN));
    if (titleEnd.get(f.index)) x2 = Math.max(x2, snapUp(titleEnd.get(f.index) + 10));
    x2 = Math.max(x2, x1 + 120);
    const y2 = snapUp(c.cy2 + MARGIN);
    plan.frames.push({ id: f.id, index: f.index, from: f.render, box: [x1, top, x2, y2] });
  }
}

// ---------------------------------------------------------------- summary
let fillOld = 0, fillNew = 0, n = 0;
for (const f of plan.frames) {
  const a = AUDIT.frames.find((x) => x.index === f.index);
  if (!a || !a.contentBBox) continue;
  const cw = a.contentBBox[2] - a.contentBBox[0], ch = a.contentBBox[3] - a.contentBBox[1];
  const ow = (f.from[2] - f.from[0]) * (f.from[3] - f.from[1]);
  const nw = (f.box[2] - f.box[0]) * (f.box[3] - f.box[1]);
  fillOld += (cw * ch) / ow; fillNew += (cw * ch) / nw; n++;
}

plan.summary = {
  frames: plan.frames.length,
  flags: plan.flags.length,
  stubs: plan.stubs.length,
  tagHide: plan.tagHide.length,
  tagMove: plan.tagMove.length,
  wires: plan.wires.length,
  texts: plan.texts.length,
  missingValue: (AUDIT.missingValue || []).length,
  avgFillBefore: n ? R((fillOld / n) * 100) : null,
  avgFillAfter: n ? R((fillNew / n) * 100) : null,
  notes: plan.notes.length
};

fs.writeFileSync(outPath, JSON.stringify(plan, null, 2));
console.log(`[annot-plan] wrote ${outPath}`);
console.log('[annot-plan] ' + JSON.stringify(plan.summary));
for (const f of plan.frames) console.log(`  frame ${f.index}: ${JSON.stringify(f.from)} -> ${JSON.stringify(f.box)}`);
for (const f of plan.flags) console.log(`  flag  ${f.net.padEnd(5)} ${JSON.stringify(f.from)} -> ${JSON.stringify(f.to)}  (off ${f.part})`);
for (const s of plan.stubs) console.log(`  stub  ${s.net.padEnd(5)} ${JSON.stringify(s.from)} -> ${JSON.stringify(s.to)}`);
for (const t of plan.tagHide) console.log(`  hide  tag ${t.id} ${t.net} (${t.why})`);
for (const t of plan.tagMove) console.log(`  move  tag ${t.id} ${t.net} ${JSON.stringify(t.from)} -> ${JSON.stringify(t.to)}`);
for (const w of plan.wires) console.log(`  wire  ${String(w.net).padEnd(10)} ${w.from.length / 2}->${w.to.length / 2} pts`);
for (const t of plan.texts) console.log(`  text  "${t.to}"`);
for (const nt of plan.notes) console.log('  note: ' + nt);

// ---------------------------------------------------------------- emit bridge snippets
if (emitDir) {
  fs.mkdirSync(emitDir, { recursive: true });
  const j = (v) => JSON.stringify(v);

  const head = (title, why) => `// ${title}\n// ${why}\n// generated by scripts/sch-annot-plan.mjs -- do not edit by hand\n\n`;

  const A = head('annot A — refit the six module frames',
    'draw [y1,y2] with modify(): topLeftY must be -y2, never the raw y1') + `
var BOX = ${j(plan.frames.map((f) => ({ id: f.id, box: f.box })))};
var out = { ok: [], err: [] };
for (var i = 0; i < BOX.length; i++) {
  var b = BOX[i].box;
  var w = b[2] - b[0], h = b[3] - b[1];
  try {
    var r = await eda.sch_PrimitiveRectangle.modify(BOX[i].id, {
      topLeftX: b[0], topLeftY: -b[3], width: w, height: h
    });
    out.ok.push({ id: BOX[i].id, box: b });
  } catch (e) { out.err.push(BOX[i].id + ' ' + String(e)); }
}
out.counts = { frames: BOX.length, ok: out.ok.length, err: out.err.length };
return out;
`;

  const B = head('annot B — lengthen the flag stubs, then move the flags clear of the symbols',
    'wire first, flag second: the flag anchor must end up on the extended stub') + `
var STUB = ${j(plan.stubs.map((s) => ({ id: s.id, line: s.to })))};
var FLAG = ${j(plan.flags.map((f) => ({ id: f.id, net: f.net, to: f.to })))};
var out = { stubs: [], flags: [], err: [] };

for (var i = 0; i < STUB.length; i++) {
  try {
    var ws = await eda.sch_PrimitiveWire.get([STUB[i].id]);
    var w0 = ws && ws[0];
    if (!w0) { out.err.push('wire missing ' + STUB[i].id); continue; }
    var aw = w0.toAsync();
    aw.setState_Line(STUB[i].line);
    aw.done();
    out.stubs.push(STUB[i].id);
  } catch (e) { out.err.push('stub ' + STUB[i].id + ' ' + String(e)); }
}

for (var k = 0; k < FLAG.length; k++) {
  try {
    var cs = await eda.sch_PrimitiveComponent.get([FLAG[k].id]);
    var c0 = cs && cs[0];
    if (!c0) { out.err.push('flag missing ' + FLAG[k].id); continue; }
    var ac = c0.toAsync();
    ac.setState_X(FLAG[k].to[0]);
    ac.setState_Y(FLAG[k].to[1]);
    ac.done();
    out.flags.push({ id: FLAG[k].id, net: FLAG[k].net, at: FLAG[k].to });
  } catch (e) { out.err.push('flag ' + FLAG[k].id + ' ' + String(e)); }
}

out.counts = { stubs: out.stubs.length, flags: out.flags.length, err: out.err.length };
return out;
`;

  const C = head('annot C — one net name per wire, plus the redundant wire tags on flag stubs',
    'a visible Name attribute is what paints the net name; hide all but one') + `
var HIDE = ${j(plan.tagHide.map((t) => ({ id: t.id, net: t.net })))};
var MOVE = ${j(plan.tagMove.map((t) => ({ id: t.id, net: t.net, to: t.to })))};
var LINE = ${j(plan.wires.map((w) => ({ id: w.id, net: w.net, line: w.to })))};
var out = { hidden: [], moved: [], rewired: [], err: [] };

for (var i = 0; i < HIDE.length; i++) {
  try {
    await eda.sch_PrimitiveAttribute.modify(HIDE[i].id, { valueVisible: false });
    out.hidden.push(HIDE[i].id);
  } catch (e) { out.err.push('hide ' + HIDE[i].id + ' ' + String(e)); }
}

for (var m = 0; m < MOVE.length; m++) {
  try {
    await eda.sch_PrimitiveAttribute.modify(MOVE[m].id, { x: MOVE[m].to[0], y: MOVE[m].to[1], valueVisible: true });
    out.moved.push({ id: MOVE[m].id, net: MOVE[m].net, at: MOVE[m].to });
  } catch (e) { out.err.push('move ' + MOVE[m].id + ' ' + String(e)); }
}

for (var k = 0; k < LINE.length; k++) {
  try {
    var ws = await eda.sch_PrimitiveWire.get([LINE[k].id]);
    var w0 = ws && ws[0];
    if (!w0) { out.err.push('wire missing ' + LINE[k].id); continue; }
    var aw = w0.toAsync();
    aw.setState_Line(LINE[k].line);
    aw.done();
    out.rewired.push({ id: LINE[k].id, net: LINE[k].net, pts: LINE[k].line.length / 2 });
  } catch (e) { out.err.push('wire ' + LINE[k].id + ' ' + String(e)); }
}

out.counts = { hidden: out.hidden.length, moved: out.moved.length, rewired: out.rewired.length, err: out.err.length };
return out;
`;

  const D = head('annot D — shorten the module headings so they fit inside their frames',
    'the roll call moved onto the symbols; the heading keeps the module name') + `
var TXT = ${j(plan.texts.map((t) => ({ id: t.id, to: t.to, fs: t.fs })))};
var out = { ok: [], err: [] };
for (var i = 0; i < TXT.length; i++) {
  try {
    var ts = await eda.sch_PrimitiveText.get([TXT[i].id]);
    var t0 = ts && ts[0];
    if (!t0) { out.err.push('text missing ' + TXT[i].id); continue; }
    var at = t0.toAsync();
    at.setState_Content(TXT[i].to);
    if (TXT[i].fs) at.setState_FontSize(TXT[i].fs);
    at.done();
    out.ok.push({ id: TXT[i].id, to: TXT[i].to });
  } catch (e) { out.err.push('text ' + TXT[i].id + ' ' + String(e)); }
}
out.counts = { texts: TXT.length, ok: out.ok.length, err: out.err.length };
return out;
`;

  fs.writeFileSync(path.join(emitDir, 'A-frames.js'), A);
  fs.writeFileSync(path.join(emitDir, 'B-flags.js'), B);
  fs.writeFileSync(path.join(emitDir, 'C-wires.js'), C);
  fs.writeFileSync(path.join(emitDir, 'D-texts.js'), D);
  fs.writeFileSync(path.join(emitDir, 'RUN.txt'),
    'Run these in order, one bridge call each:\n' +
    '  node scripts/eda-exec.mjs scripts/snippets/gen/A-frames.js --out gen-a.json --unwrap\n' +
    '  node scripts/eda-exec.mjs scripts/snippets/gen/B-flags.js  --out gen-b.json --unwrap\n' +
    '  node scripts/eda-exec.mjs scripts/snippets/gen/C-wires.js  --out gen-c.json --unwrap\n' +
    '  node scripts/eda-exec.mjs scripts/snippets/gen/D-texts.js  --out gen-d.json --unwrap\n');
  console.log(`[annot-plan] emitted 4 snippets into ${emitDir}`);
}
