// sch-annot-audit.js — read-only diagnostic for three drawing-quality complaints.
//
// Answers, in one pass:
//   1. Which net flags sit ON TOP of a component symbol (visually obscuring it)?
//   2. Which nets carry MORE THAN ONE flag, and do those flags share a wire
//      (i.e. the same net name is painted several times along one run)?
//   3. Which parts have no visible Value / no Value at all — "电阻没有关键参数"?
//   4. How much whitespace does each module frame waste (content bbox vs frame box)?
//
// It changes NOTHING. Every number here is used to build a repair plan.
//
// RECTANGLE NOTE: frames are reported in RENDER space
//   render y1 = -(TopLeftY + h),  y2 = -TopLeftY
// because the stored TopLeftY is mirrored (see sch-collision-check.js header).
//
// FLAG GEOMETRY NOTE: a net flag is a Component with a net and no designator. Its drawn glyph
// is a bar plus the net text, roughly 8x8 units around its anchor for power symbols and wider
// for GND-style flags. There is no bbox API, so the flag box uses FLAG_HALF for the glyph and
// the text width estimate textW(name, fs) for the label, matching sch-label-check.js.

var FLAG_HALF = 9;      // half-extent of the flag glyph itself
var FS = 10;            // drawn font size (getState_FontSize lies, see sch-label-check.js)
var PAD = 12;           // part halo used for the flag-vs-symbol clearance test
var R = function (v) { return Math.round(v * 10) / 10; };

var out = {
  flags: [], flagOnPart: [], dupFlags: [], missingValue: [],
  frames: [], err: []
};

function tw(s) { return Math.max(String(s || '').length, 1) * FS * 0.62; }
function box(x1, y1, x2, y2) {
  return { x1: R(Math.min(x1, x2)), y1: R(Math.min(y1, y2)), x2: R(Math.max(x1, x2)), y2: R(Math.max(y1, y2)) };
}
function hit(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2; }

// ------------------------------------------------------------------ components
var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }

var parts = [];
var flags = [];

for (var i = 0; i < all.length; i++) {
  var c = all[i];
  var des = c.getState_Designator ? c.getState_Designator() : null;
  var net = c.getState_Net ? c.getState_Net() : '';
  var id = c.getState_PrimitiveId();
  var cx = c.getState_X(), cy = c.getState_Y();
  var rot = c.getState_Rotation ? c.getState_Rotation() : 0;

  // ---- net flag: has a net, has no designator
  if (!des && net) {
    var w = tw(net);
    flags.push({
      id: id, net: net, x: R(cx), y: R(cy), rot: rot,
      name: c.getState_Name ? c.getState_Name() : null,
      // glyph box + the text that is painted beside/above it
      glyph: box(cx - FLAG_HALF, cy - FLAG_HALF, cx + FLAG_HALF, cy + FLAG_HALF),
      text: box(cx - w / 2, cy + FS / 2, cx + w / 2, cy + FS / 2 + FS)
    });
    continue;
  }
  if (!des) continue;

  // ---- real part: pin-bbox halo
  var pins = [];
  try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id) || []; } catch (e) { }
  var x1 = cx, y1 = cy, x2 = cx, y2 = cy;
  for (var p = 0; p < pins.length; p++) {
    if (pins[p].x < x1) x1 = pins[p].x;
    if (pins[p].x > x2) x2 = pins[p].x;
    if (pins[p].y < y1) y1 = pins[p].y;
    if (pins[p].y > y2) y2 = pins[p].y;
  }
  var pb = box(x1 - PAD, y1 - PAD, x2 + PAD, y2 + PAD);

  // ---- attribute audit for bug 3
  var valText = null, valVisible = null, nameText = null, desText = null;
  var attrIds = [];
  try { attrIds = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(id) || []; } catch (e) { }
  var attrs = [];
  try { attrs = attrIds.length ? await eda.sch_PrimitiveAttribute.get(attrIds) || [] : []; } catch (e) { }
  for (var a = 0; a < attrs.length; a++) {
    var k = attrs[a].getState_Key ? attrs[a].getState_Key() : null;
    var v = attrs[a].getState_Value ? String(attrs[a].getState_Value() || '') : '';
    var vis = attrs[a].getState_ValueVisible ? attrs[a].getState_ValueVisible() : null;
    if (k === 'Value') { valText = v; valVisible = vis; }
    if (k === 'Name') { nameText = v; }
    if (k === 'Designator') { desText = v; }
  }

  parts.push({
    des: des, id: id, at: [R(cx), R(cy)], rot: rot, box: pb,
    value: valText, valueVisible: valVisible, name: nameText
  });

  // A part with no value, an empty value, or a hidden value is "missing key parameter".
  // Name holds a formula like ={Value} and is often hidden on purpose — do not use it as
  // a substitute: if Value itself is absent the canvas has nothing to draw.
  var missing = (valText === null) || (String(valText).trim() === '');
  if (missing) {
    out.missingValue.push({
      des: des, name: nameText, value: valText, valueVisible: valVisible,
      at: [R(cx), R(cy)], note: valText === null ? 'no Value attribute' : 'empty Value'
    });
  } else if (valVisible === false) {
    out.missingValue.push({
      des: des, name: nameText, value: valText, valueVisible: false,
      at: [R(cx), R(cy)], note: 'Value hidden from drawing'
    });
  }
}

out.flags = flags.map(function (f) {
  return { id: f.id, net: f.net, x: f.x, y: f.y, name: f.name };
});

// ------------------------------------------------------------------ 1. flag over a symbol
for (var fi = 0; fi < flags.length; fi++) {
  for (var pi = 0; pi < parts.length; pi++) {
    var F = flags[fi], P = parts[pi];
    var g = hit(F.glyph, P.box), t = hit(F.text, P.box);
    if (g || t) {
      out.flagOnPart.push({
        net: F.net, flagAt: [F.x, F.y], part: P.des, partAt: P.at,
        glyphHits: g, textHits: t,
        // how far the flag would have to move to clear the part
        clearance: [R(Math.max(F.glyph.x1 - P.box.x2, P.box.x1 - F.glyph.x2)),
                    R(Math.max(F.glyph.y1 - P.box.y2, P.box.y1 - F.glyph.y2))]
      });
    }
  }
}
out.flagOnPart.sort(function (u, v) { return u.part.localeCompare(v.part); });

// ------------------------------------------------------------------ 2. duplicated nets
var byNet = {};
for (var gi = 0; gi < flags.length; gi++) {
  var n = flags[gi].net;
  if (!byNet[n]) byNet[n] = [];
  byNet[n].push(flags[gi]);
}
for (var netName in byNet) {
  var list = byNet[netName];
  if (list.length < 2) continue;
  var entries = [];
  for (var li = 0; li < list.length; li++) {
    var f2 = list[li];
    // nearest other flag of the SAME net, and the Manhattan separation
    var nearest = null, best = 1e9;
    for (var lj = 0; lj < list.length; lj++) {
      if (lj === li) continue;
      var d = Math.abs(list[lj].x - f2.x) + Math.abs(list[lj].y - f2.y);
      if (d < best) { best = d; nearest = list[lj]; }
    }
    entries.push({ id: f2.id, at: [f2.x, f2.y], nearestSameNet: nearest ? [nearest.x, nearest.y] : null, dist: R(best) });
  }
  out.dupFlags.push({ net: netName, count: list.length, entries: entries });
}
out.dupFlags.sort(function (u, v) { return v.count - u.count; });

// ------------------------------------------------------------------ 4. frame fit
var rs = [];
try { rs = await eda.sch_PrimitiveRectangle.getAll() || []; } catch (e) { out.err.push('rect ' + String(e)); }

for (var ri = 0; ri < rs.length; ri++) {
  var r = rs[ri];
  var tx = r.getState_TopLeftX(), ty = r.getState_TopLeftY();
  var rw = r.getState_Width(), rh = r.getState_Height();
  var fy1 = -(ty + rh), fy2 = -ty;

  // content bbox: part halos + flag glyphs whose anchor falls inside this frame
  var bx1 = 1e9, by1 = 1e9, bx2 = -1e9, by2 = -1e9;
  var nParts = 0, nFlags = 0;
  for (var qi = 0; qi < parts.length; qi++) {
    var P2 = parts[qi];
    if (P2.at[0] < tx || P2.at[0] > tx + rw || P2.at[1] < fy1 || P2.at[1] > fy2) continue;
    nParts++;
    if (P2.box.x1 < bx1) bx1 = P2.box.x1;
    if (P2.box.y1 < by1) by1 = P2.box.y1;
    if (P2.box.x2 > bx2) bx2 = P2.box.x2;
    if (P2.box.y2 > by2) by2 = P2.box.y2;
  }
  for (var qj = 0; qj < flags.length; qj++) {
    var F2 = flags[qj];
    if (F2.x < tx || F2.x > tx + rw || F2.y < fy1 || F2.y > fy2) continue;
    nFlags++;
    if (F2.text.x1 < bx1) bx1 = F2.text.x1;
    if (F2.text.y1 < by1) by1 = F2.text.y1;
    if (F2.text.x2 > bx2) bx2 = F2.text.x2;
    if (F2.text.y2 > by2) by2 = F2.text.y2;
  }
  if (bx1 > bx2) { bx1 = tx; bx2 = tx + rw; by1 = fy1; by2 = fy2; }

  var frameArea = rw * rh;
  var contentArea = (bx2 - bx1) * (by2 - by1);
  out.frames.push({
    index: ri, id: r.getState_PrimitiveId(),
    render: [R(tx), R(fy1), R(tx + rw), R(fy2)],
    wh: [rw, rh],
    parts: nParts, flags: nFlags,
    contentBBox: [R(bx1), R(by1), R(bx2), R(by2)],
    // margins the frame wastes on each side, and the area fill ratio
    margins: { left: R(bx1 - tx), bottom: R(by1 - fy1), right: R(tx + rw - bx2), top: R(fy2 - by2) },
    fillPct: frameArea > 0 ? R(contentArea / frameArea * 100) : 0
  });
}

// ------------------------------------------------------------------ summary
out.counts = {
  parts: parts.length,
  flags: flags.length,
  flagOnPart: out.flagOnPart.length,
  netsWithMultipleFlags: out.dupFlags.length,
  duplicateFlagsTotal: out.dupFlags.reduce(function (s, d) { return s + d.count; }, 0),
  missingValue: out.missingValue.length,
  frames: out.frames.length,
  worstFillPct: out.frames.length ? Math.min.apply(null, out.frames.map(function (f) { return f.fillPct; })) : null
};
return out;
