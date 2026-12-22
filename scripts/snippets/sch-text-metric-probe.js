// sch-text-metric-probe.js — MEASURE how a free text's ink box relates to its anchor.
//
// WHY THIS EXISTS
//   There is no bounding-box API for ISCH_PrimitiveText, and getState_X/Y() alone cannot
//   tell you whether Y is the text's TOP edge, its CENTRE, or its BOTTOM edge. Guessing
//   wrong shifts every text-overlap report by half a line height — enough to invent
//   collisions that do not exist, or hide ones that do.
//
//   Worse, EVERY free text on this page reports `getState_AlignMode() === 5`, which the enum
//   documents as CENTER. If that is literally true the module titles are centred on their
//   anchor, not left-aligned, and their ink extends half a title-width to the LEFT of
//   `frameX+12` — i.e. outside the frame. That is testable, not arguable: see METHOD.
//
// METHOD (same trick that pinned down the rectangle Y-mirror)
//   Plant one oversized probe text in an empty corner, read `zoomToAllPrimitives()`, delete
//   it, repeat per alignMode. The oracle reports render-space bounds of everything drawn, so
//   a single probe moves exactly the two edges its ink occupies:
//
//     anchor (1600, 20), fontSize 200, one ASCII glyph (w ~= 110, line height 250)
//       align 5 CENTER   ink X [1545,1655]  Y [-105,145] -> right +12,  bottom -105
//       align 3 L_BOTTOM ink X [1600,1710]  Y [  20,270] -> right +67,  bottom   20
//       align 1 L_TOP    ink X [1600,1710]  Y [-230, 20] -> right +67,  bottom -230
//
//   `deltaRight` therefore separates horizontal CENTER (small) from LEFT (large), and
//   `deltaBottom` separates vertical CENTER / BOTTOM / TOP. Everything is measurement.
//
//   `restored === true` proves every probe was deleted and the page is clean again.
//   NOTHING PERSISTS: each probe is deleted immediately after its measurement.

var out = { baseline: null, runs: [], final: null, restored: null, err: [] };
var R = function (v) { return Math.round(v * 100) / 100; };
// NOTE: zoomToAllPrimitives() returns a PROMISE. Reading .left off the un-awaited return
// value yields undefined for every edge and silently turns every delta into null.
async function bounds() {
  var b = await eda.dmt_EditorControl.zoomToAllPrimitives();
  return { left: R(b.left), right: R(b.right), top: R(b.top), bottom: R(b.bottom) };
}

try { out.baseline = await bounds(); } catch (e) { out.err.push('baseline ' + String(e)); return out; }

var CASES = [
  { align: 5, text: 'M', label: 'CENTER(5)' },
  { align: 3, text: 'M', label: 'LEFT_BOTTOM(3)' },
  { align: 1, text: 'M', label: 'LEFT_TOP(1)' }
];

for (var i = 0; i < CASES.length; i++) {
  var cs = CASES[i], p = null, rec = { label: cs.label, align: cs.align, ok: false };
  try {
    p = await eda.sch_PrimitiveText.create(1600, 20, cs.text, 0, null, null, 200, false, false, false, cs.align);
  } catch (e) { out.err.push('create ' + cs.label + ' ' + String(e)); }
  if (p) {
    rec.id = p.getState_PrimitiveId();
    rec.readBack = { x: R(p.getState_X()), y: R(p.getState_Y()), fs: p.getState_FontSize(), align: p.getState_AlignMode() };
    var after = await bounds();
    rec.after = after;
    rec.deltaBottom = R(after.bottom - out.baseline.bottom);
    rec.deltaTop = R(after.top - out.baseline.top);
    rec.deltaLeft = R(after.left - out.baseline.left);
    rec.deltaRight = R(after.right - out.baseline.right);
    // Ink height for fs 200 is ~250. Anchor y = 20.
    //   bottom edge at 20-boost  -> deltaBottom about -105 : y is the CENTRE
    //   bottom edge at y         -> deltaBottom about   20 : y is the BOTTOM edge
    //   bottom edge at y-250     -> deltaBottom about -230 : y is the TOP edge
    rec.vertical = rec.deltaBottom > -60 ? 'BOTTOM' : (rec.deltaBottom > -180 ? 'CENTRE' : 'TOP');
    // Ink width ~110 at fs 200, anchor x = 1600.
    //   left-aligned  -> ink [1600,1710] -> deltaRight ~= +67
    //   centred       -> ink [1545,1655] -> deltaRight ~= +12
    rec.horizontal = rec.deltaRight > 40 ? 'LEFT' : 'CENTRE';
    rec.ok = true;
    try { await eda.sch_PrimitiveText.delete(p); } catch (e) { out.err.push('delete ' + cs.label + ' ' + String(e)); }
  }
  out.runs.push(rec);
}

try {
  out.final = await bounds();
  out.restored = JSON.stringify(out.final) === JSON.stringify(out.baseline);
} catch (e) { out.err.push('final ' + String(e)); }

return out;
