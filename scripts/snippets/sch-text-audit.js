// sch-text-audit.js — READ-ONLY. Find free TEXT primitives that sit on top of a symbol,
// on top of a frame edge, or on top of each other.
//
// WHY THIS EXISTS
//   `sch-collision-check.js` compares part-vs-part and part-vs-frame only. Module titles
//   (`④ 主控 STM32F103C8T6`) and annotation notes (`K_SNS：4252±5%`, `根据K_SNS=Iout/Isns…`)
//   are `sch_PrimitiveText` objects, so they were never checked against anything. On a dense
//   schematic they routinely end up in the middle of a symbol body.
//
// HOW THE BOX IS OBTAINED — MEASURED, NOT COMPUTED  (this is the important part)
//   There is no per-text bounding-box property, but
//       await eda.sch_Primitive.getPrimitivesBBox([textId])
//   returns the REAL drawn extent { minX, minY, maxX, maxY }. Use it. Do not estimate.
//
//   Earlier versions of this file derived the box from getState_AlignMode() plus a
//   char-width model. Both halves of that are unreliable:
//     * getState_AlignMode() is LOSSY. A create() with alignMode N renders correctly, but a
//       later getAll() reports a packed value 2 + 2*row + col (0..2 each). Measured with
//       sch-text-align-bbox.js: asked 1..9 -> reports 2,4,6,3,5,7,4,6,8. Value 4 is produced
//       by BOTH LEFT_MIDDLE and RIGHT_TOP, so the getter cannot recover the alignment at all.
//       Trusting it silently reports a left-aligned note as centred, or vice versa.
//     * CJK width is not a fixed 1.0 em — the same string measured 148.86 at fs 40 for
//       'MMMMM' (0.744 em/char, not the 0.55 the old model assumed).
//   So the model is kept ONLY as a fallback for the rare case where the bbox call fails.
//
// ALIGN REFERENCE (write side — this IS reliable, verified end to end)
//   ESCH_PrimitiveTextAlignMode passed to create()/modify():
//     1 LEFT_TOP      2 LEFT_MIDDLE   3 LEFT_BOTTOM
//     4 CENTER_TOP    5 CENTER        6 CENTER_BOTTOM
//     7 RIGHT_TOP     8 RIGHT_MIDDLE  9 RIGHT_BOTTOM
//   column = floor((a-1)/3)  (0 left, 1 centre, 2 right)
//   row    = (a-1) % 3       (0 top, 1 middle, 2 bottom)
//   Anchor Y is Y-UP: row 0 puts the anchor at the ink TOP (box [y-h, y]),
//   row 2 puts it at the ink BOTTOM (box [y, y+h]).
//
// TWO PASSES, like every other checker in this toolkit:
//   pad    PAD    = 14  conservative halo
//   strict STRICT = 6   close to the drawn body  <-- judge REAL overlaps by this one
//   A title baseline 4 units above a pin-bbox edge is a pad artefact, not a collision; the
//   strict pass removes it. Judge by `overlapsStrict` / `textOverlapsStrict`.
//
// Output: { texts, parts, overlaps, overlapsStrict, textOverlaps, textOverlapsStrict,
//           dupTexts, counts, err }
//   each texts[] entry: { id, text, x, y, fs, alignRaw, measured:true|false, box }

var R = function (v) { return Math.round(v * 10) / 10; };
var PAD = 14;
var STRICT = 6;
var FS_FALLBACK = 12;
var LH = 1.02;                       // measured: fs 200 -> single-line ink height 204

var out = {
  texts: [], parts: [], overlaps: [], overlapsStrict: [],
  textOverlaps: [], textOverlapsStrict: [], dupTexts: [], counts: {}, err: []
};

// ------------------------------------------------ fallback model (only if bbox fails)
function charW(cp) { return cp > 0x2e80 ? 1.0 : 0.745; }
function lineW(s, fs) {
  var w = 0;
  for (var i = 0; i < s.length; i++) w += charW(s.codePointAt(i));
  return w * fs;
}
function modelBox(x, y, str, fs, align) {
  var s = String(str == null ? '' : str);
  var lines = s.split('\n');
  var w = 0;
  for (var i = 0; i < lines.length; i++) w = Math.max(w, lineW(lines[i], fs));
  var h = lines.length * fs * LH;
  var a = (align === null || align === undefined) ? 2 : align;
  var col = Math.floor((a - 1) / 3);
  var row = (a - 1) % 3;
  var x1 = x;
  if (col === 1) x1 = x - w / 2;
  else if (col === 2) x1 = x - w;
  var y1;
  if (row === 0) y1 = y - h;
  else if (row === 1) y1 = y - h / 2;
  else y1 = y;
  return { x1: R(x1), y1: R(y1), x2: R(x1 + w), y2: R(y1 + h), w: R(w), h: R(h) };
}

// ------------------------------------------------ free texts, measured where possible
var ts = [];
try { ts = await eda.sch_PrimitiveText.getAll() || []; } catch (e) { out.err.push('text ' + String(e)); }

for (var i = 0; i < ts.length; i++) {
  var t = ts[i], rec = {}, str = '';
  try { rec.id = t.getState_PrimitiveId(); } catch (e) { }
  try { str = t.getState_Content ? t.getState_Content() : null; } catch (e) { }
  if (str == null) { try { str = t.getState_Text ? t.getState_Text() : ''; } catch (e) { } }
  rec.text = str;
  try { rec.x = R(t.getState_X()); } catch (e) { rec.x = 0; }
  try { rec.y = R(t.getState_Y()); } catch (e) { rec.y = 0; }
  var fs = null;
  try { fs = t.getState_FontSize ? t.getState_FontSize() : null; } catch (e) { }
  rec.fs = (typeof fs === 'number' && fs > 1) ? fs : FS_FALLBACK;
  try { rec.alignRaw = t.getState_AlignMode ? t.getState_AlignMode() : null; } catch (e) { rec.alignRaw = null; }

  rec.measured = false;
  try {
    var bb = await eda.sch_Primitive.getPrimitivesBBox([rec.id]);
    if (bb && bb.maxX > bb.minX && bb.maxY > bb.minY) {
      rec.box = { x1: R(bb.minX), y1: R(bb.minY), x2: R(bb.maxX), y2: R(bb.maxY), w: R(bb.maxX - bb.minX), h: R(bb.maxY - bb.minY) };
      rec.measured = true;
    }
  } catch (e) { out.err.push('bbox ' + rec.id + ' ' + String(e)); }
  if (!rec.measured) rec.box = modelBox(rec.x, rec.y, rec.text, rec.fs, 2);

  out.texts.push(rec);
}

// ------------------------------------------------ symbols
var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('all ' + String(e)); }
for (var j = 0; j < all.length; j++) {
  var c = all[j];
  var des = c.getState_Designator ? c.getState_Designator() : null;
  var net = c.getState_Net ? c.getState_Net() : null;
  if (!des) continue;                    // net flags / power symbols are not text targets
  var id = c.getState_PrimitiveId();
  var cx = c.getState_X(), cy = c.getState_Y();
  var pins = [];
  try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id) || []; } catch (e) { }
  var x1 = cx, y1 = cy, x2 = cx, y2 = cy;
  for (var p = 0; p < pins.length; p++) {
    if (pins[p].x < x1) x1 = pins[p].x;
    if (pins[p].x > x2) x2 = pins[p].x;
    if (pins[p].y < y1) y1 = pins[p].y;
    if (pins[p].y > y2) y2 = pins[p].y;
  }
  out.parts.push({
    des: des, net: net || null, at: [R(cx), R(cy)], pins: pins.length,
    box: { x1: R(x1 - PAD), y1: R(y1 - PAD), x2: R(x2 + PAD), y2: R(y2 + PAD) },
    strict: { x1: R(x1 - STRICT), y1: R(y1 - STRICT), x2: R(x2 + STRICT), y2: R(y2 + STRICT) }
  });
}

// ------------------------------------------------ comparisons
function hit(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2; }
function ov(a, b) {
  return {
    ox: R(Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)),
    oy: R(Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1))
  };
}

for (var a = 0; a < out.texts.length; a++) {
  var T = out.texts[a], hitPad = [], hitStr = [];
  for (var b = 0; b < out.parts.length; b++) {
    var P = out.parts[b];
    if (hit(T.box, P.box)) { var o1 = ov(T.box, P.box); hitPad.push({ des: P.des, ox: o1.ox, oy: o1.oy }); }
    if (hit(T.box, P.strict)) { var o2 = ov(T.box, P.strict); hitStr.push({ des: P.des, ox: o2.ox, oy: o2.oy }); }
  }
  var base = { text: T.text, id: T.id, at: [T.x, T.y], fs: T.fs, alignRaw: T.alignRaw, box: T.box };
  if (hitPad.length) {
    hitPad.sort(function (u, v) { return (v.ox * v.oy) - (u.ox * u.oy); });
    var r1 = {}; for (var k1 in base) r1[k1] = base[k1]; r1.hits = hitPad; out.overlaps.push(r1);
  }
  if (hitStr.length) {
    hitStr.sort(function (u, v) { return (v.ox * v.oy) - (u.ox * u.oy); });
    var r2 = {}; for (var k2 in base) r2[k2] = base[k2]; r2.hits = hitStr; out.overlapsStrict.push(r2);
  }
}

for (var m = 0; m < out.texts.length; m++) {
  for (var n = m + 1; n < out.texts.length; n++) {
    var A = out.texts[m], B = out.texts[n];
    if (!hit(A.box, B.box)) continue;
    var oo = ov(A.box, B.box);
    out.textOverlaps.push({ a: A.text, b: B.text, overlap: [oo.ox, oo.oy] });
    out.textOverlapsStrict.push({ a: A.text, b: B.text, overlap: [oo.ox, oo.oy] });
  }
}

// ------------------------------------------------ duplicates
var byText = {};
for (var q = 0; q < out.texts.length; q++) {
  var key = String(out.texts[q].text == null ? '' : out.texts[q].text);
  if (!key) continue;
  if (!byText[key]) byText[key] = [];
  byText[key].push({ id: out.texts[q].id, at: [out.texts[q].x, out.texts[q].y] });
}
for (var tk in byText) {
  if (byText[tk].length > 1) out.dupTexts.push({ text: tk, count: byText[tk].length, at: byText[tk] });
}

out.counts = {
  texts: out.texts.length,
  measured: out.texts.filter(function (r) { return r.measured; }).length,
  parts: out.parts.length,
  textOverPart: out.overlaps.length,
  textOverPartStrict: out.overlapsStrict.length,
  textOverText: out.textOverlaps.length,
  textOverTextStrict: out.textOverlapsStrict.length,
  dupTexts: out.dupTexts.length
};
return out;
