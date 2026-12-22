// Geometric sanity check for a schematic page: overlaps + frame containment.
//
// WHY THIS EXISTS
//   `eda.sch_Drc.check()` returns grouped counts only, and electrical audits say nothing
//   about whether the drawing is readable. This snippet answers the two questions a human
//   reviewer actually asks: "do symbols collide?" and "is everything inside its frame?"
//
// API FACTS THIS RELIES ON (all four were MEASURED, none are documented)
//   1. `sch_PrimitiveRectangle` has NO getState_X / getState_Y. The origin is
//      getState_TopLeftX() / getState_TopLeftY(); extent is getState_Width()/Height().
//      Reading getState_X() returns null and silently reports every frame at 0,0.
//
//   2. RECTANGLE Y IS STORED MIRRORED RELATIVE TO WHERE IT RENDERS. This is the trap that
//      made an earlier version of this checker report "0 outside frames" while the user could
//      plainly see the frames sitting far away from the schematic.
//        - create(x, Y, w, h)  renders a box spanning [Y-h, Y] and PERSISTS TopLeftY = -Y.
//        - modify(id, {topLeftY: V}) persists V verbatim, so it renders [-(V+h), -V].
//      Measured proof: a probe rect at R2's own coordinates (770,575) grew the viewport by 0
//      (it landed on R2), while the same rect at (770,-575) grew it by 650. So the RENDER
//      space is the space components' getState_Y() already live in, and the STORED rect Y is
//      its negation. The render box of a stored rect is therefore
//          yHigh = -ty ,  yLow = -(ty + h)
//      Comparing stored ty straight against component Y mirrors every frame into a phantom
//      box and makes every containment test meaningless. Always convert (see rectRenderBox).
//
//   3. There is no getBoundingBox() for a component, and eda.lib_Symbol.getDocumentSource()
//      is not exposed at runtime, so true symbol extents are unobtainable. Extent is
//      approximated by the pin bbox grown by PAD. That halo over-reports: two parts can be
//      reported as overlapping when their drawn bodies merely touch. Hence two passes:
//        partOverlaps        PAD  = 14  (conservative, catches crowding)
//        partOverlapsStrict  STRICT = 6 (near-true body, catches real collision)
//      Judge a real collision by partOverlapsStrict, not by partOverlaps.
//   4. A net flag is a Component whose pin coincides with its own net, so any flag-vs-part
//      box test is a guaranteed false positive. Those pairs are filtered out by kind.
//
// Output: { rects, rectOverlaps, partOverlaps, partOverlapsStrict, frames, outside,
//           contentBBox, counts, err }

var PAD = 14;       // conservative halo around the pin bbox
var STRICT = 6;     // close to the drawn body of a standard 2-pin symbol
var R = function (v) { return Math.round(v * 10) / 10; };
var out = {
  rects: [], rectOverlaps: [], partOverlaps: [], partOverlapsStrict: [],
  frames: [], outside: [], contentBBox: null, counts: {}, err: []
};

function box(x1, y1, x2, y2, name, extra) {
  var b = {
    name: name,
    x1: R(Math.min(x1, x2)), y1: R(Math.min(y1, y2)),
    x2: R(Math.max(x1, x2)), y2: R(Math.max(y1, y2))
  };
  if (extra) for (var k in extra) b[k] = extra[k];
  return b;
}
function hit(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2; }
function ov(a, b) {
  return {
    ox: R(Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)),
    oy: R(Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1))
  };
}

// ------------------------------------------------------------------ frames
// Convert a STORED rect to its RENDER box. See trap #2 in the header.
//   stored TopLeftY = ty  ->  renders spanning [-(ty+h), -ty]
function rectRenderBox(tx, ty, w, h) {
  return { x1: tx, y1: -(ty + h), x2: tx + w, y2: -ty };
}

var rs = [];
try { rs = await eda.sch_PrimitiveRectangle.getAll() || []; } catch (e) { out.err.push('rect ' + String(e)); }
for (var i = 0; i < rs.length; i++) {
  var r = rs[i];
  var tx = r.getState_TopLeftX(), ty = r.getState_TopLeftY();
  var w = r.getState_Width(), h = r.getState_Height();
  var rb = rectRenderBox(tx, ty, w, h);
  // A frame whose render box sits entirely at negative Y is above the page and cannot
  // enclose anything — the classic symptom of forgetting the mirror.
  if (rb.y2 < 0) out.err.push('rect#' + i + ' RENDERS at negative Y [' + R(rb.y1) + ',' + R(rb.y2) + '] — it is off-sheet; stored TopLeftY=' + ty + ' must be negated');
  out.rects.push(box(rb.x1, rb.y1, rb.x2, rb.y2, 'rect#' + i, {
    id: r.getState_PrimitiveId(),
    storedTopLeftY: ty,
    renderY: [R(rb.y1), R(rb.y2)],
    wh: [w, h]
  }));
}
for (var a1 = 0; a1 < out.rects.length; a1++) {
  for (var b1 = a1 + 1; b1 < out.rects.length; b1++) {
    if (hit(out.rects[a1], out.rects[b1])) {
      var o1 = ov(out.rects[a1], out.rects[b1]);
      out.rectOverlaps.push({ a: out.rects[a1].name, b: out.rects[b1].name, overlap: [o1.ox, o1.oy] });
    }
  }
}

// ------------------------------------------------------------------ symbols
var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('all ' + String(e)); }
var parts = [];
for (var j = 0; j < all.length; j++) {
  var c = all[j];
  var des = c.getState_Designator ? c.getState_Designator() : null;
  var net = c.getState_Net ? c.getState_Net() : null;
  var id = c.getState_PrimitiveId();
  var cx = c.getState_X(), cy = c.getState_Y();
  if (!des && net) { parts.push(box(cx - 10, cy - 10, cx + 10, cy + 10, 'FLAG:' + net, { kind: 'flag' })); continue; }
  if (!des) continue;
  var pins = [];
  try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id) || []; } catch (e) { }
  var x1 = cx, y1 = cy, x2 = cx, y2 = cy;
  for (var p = 0; p < pins.length; p++) {
    if (pins[p].x < x1) x1 = pins[p].x;
    if (pins[p].x > x2) x2 = pins[p].x;
    if (pins[p].y < y1) y1 = pins[p].y;
    if (pins[p].y > y2) y2 = pins[p].y;
  }
  var extra = { kind: 'part', at: [cx, cy], rot: c.getState_Rotation ? c.getState_Rotation() : null, pins: pins.length };
  var pb = box(x1 - PAD, y1 - PAD, x2 + PAD, y2 + PAD, des, extra);
  pb.strict = [R(x1 - STRICT), R(y1 - STRICT), R(x2 + STRICT), R(y2 + STRICT)];
  parts.push(pb);
}

function overlapPass(list, strict) {
  var found = [];
  for (var m = 0; m < list.length; m++) {
    for (var n = m + 1; n < list.length; n++) {
      var A = list[m], B = list[n];
      // a net flag is pinned onto its own pin — never a real collision
      if (A.kind === 'flag' || B.kind === 'flag') continue;
      var ax1 = A.x1, ay1 = A.y1, ax2 = A.x2, ay2 = A.y2;
      var bx1 = B.x1, by1 = B.y1, bx2 = B.x2, by2 = B.y2;
      if (strict) { ax1 = A.strict[0]; ay1 = A.strict[1]; ax2 = A.strict[2]; ay2 = A.strict[3]; bx1 = B.strict[0]; by1 = B.strict[1]; bx2 = B.strict[2]; by2 = B.strict[3]; }
      var a = { x1: ax1, y1: ay1, x2: ax2, y2: ay2 }, b = { x1: bx1, y1: by1, x2: bx2, y2: by2 };
      if (hit(a, b)) {
        var o = ov(a, b);
        found.push({ a: A.name, b: B.name, overlap: [o.ox, o.oy], aBox: [a.x1, a.y1, a.x2, a.y2], bBox: [b.x1, b.y1, b.x2, b.y2] });
      }
    }
  }
  found.sort(function (u, v) { return (v.overlap[0] * v.overlap[1]) - (u.overlap[0] * u.overlap[1]); });
  return found;
}
out.partOverlaps = overlapPass(parts, false);
out.partOverlapsStrict = overlapPass(parts, true);

// ------------------------------------------------------------------ containment
for (var s = 0; s < out.rects.length; s++) out.frames.push({ name: out.rects[s].name, inside: 0 });
for (var q = 0; q < parts.length; q++) {
  if (parts[q].kind === 'flag') continue;
  var pt = parts[q], insideAny = false;
  for (var s2 = 0; s2 < out.rects.length; s2++) {
    var rc = out.rects[s2];
    if (pt.x1 >= rc.x1 && pt.x2 <= rc.x2 && pt.y1 >= rc.y1 && pt.y2 <= rc.y2) {
      insideAny = true;
      out.frames[s2].inside++;
      break;
    }
  }
  if (!insideAny) out.outside.push(pt.name + ' [' + pt.x1 + ',' + pt.y1 + ' ' + pt.x2 + ',' + pt.y2 + ']');
}

// ------------------------------------------------------------------ totals
var gx1 = 1e9, gy1 = 1e9, gx2 = -1e9, gy2 = -1e9;
for (var t = 0; t < parts.length; t++) {
  var b2 = parts[t];
  if (b2.x1 < gx1) gx1 = b2.x1;
  if (b2.y1 < gy1) gy1 = b2.y1;
  if (b2.x2 > gx2) gx2 = b2.x2;
  if (b2.y2 > gy2) gy2 = b2.y2;
}
out.contentBBox = [R(gx1), R(gy1), R(gx2), R(gy2)];
out.counts = {
  rects: out.rects.length,
  symbols: parts.filter(function (x) { return x.kind === 'part'; }).length,
  flags: parts.filter(function (x) { return x.kind === 'flag'; }).length,
  rectOverlaps: out.rectOverlaps.length,
  partOverlaps: out.partOverlaps.length,
  partOverlapsStrict: out.partOverlapsStrict.length,
  outsideFrames: out.outside.length
};
return out;
