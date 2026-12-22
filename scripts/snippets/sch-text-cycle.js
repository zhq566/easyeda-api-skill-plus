// sch-text-cycle.js — READ-ONLY. Dump every free text with its REAL rendered bbox.
//
// WHY: getState_AlignMode() is NOT trustworthy. After a create() settles, the getter
// reports a different packed number than the one you passed in. Two competing theories
// were possible:
//   (A) the renderer honours the create-time alignMode, and only the getter lies
//   (B) the renderer honours the settled value, so the drawn box is really different
// This snippet settles it by asking the geometry subsystem (getPrimitivesBBox), which
// is independent of the getter. Compare the measured box against what each theory predicts.
//
// Output per text: id, content, x, y, fs, alignRaw, bx1/by1/bx2/by2 (measured, Y-up),
// plus derived dxMin/dxMax/dyMin/dyMax relative to the anchor. A LEFT-aligned text has
// dxMin ~ 0; CENTER has dxMin ~ -w/2; RIGHT has dxMax ~ 0. Same for rows on Y.
var out = { texts: [], err: [] };
var ts = [];
try { ts = await eda.sch_PrimitiveText.getAll() || []; } catch (e) { out.err.push('getAll ' + String(e)); }

for (var i = 0; i < ts.length; i++) {
  var t = ts[i], r = {};
  try { r.id = t.getState_PrimitiveId(); } catch (e) { }
  try { r.content = String(t.getState_Content() || ''); } catch (e) { }
  try { r.x = Math.round(t.getState_X() * 100) / 100; } catch (e) { }
  try { r.y = Math.round(t.getState_Y() * 100) / 100; } catch (e) { }
  try { r.fs = t.getState_FontSize(); } catch (e) { }
  try { r.alignRaw = t.getState_AlignMode(); } catch (e) { }
  try { r.rot = t.getState_Rotation(); } catch (e) { }
  try {
    var bb = await eda.sch_Primitive.getPrimitivesBBox([r.id]);
    if (bb) {
      r.bx1 = Math.round(bb.minX * 100) / 100;
      r.by1 = Math.round(bb.minY * 100) / 100;
      r.bx2 = Math.round(bb.maxX * 100) / 100;
      r.by2 = Math.round(bb.maxY * 100) / 100;
      r.w = Math.round((bb.maxX - bb.minX) * 100) / 100;
      r.h = Math.round((bb.maxY - bb.minY) * 100) / 100;
      r.dxMin = Math.round((bb.minX - r.x) * 100) / 100;
      r.dxMax = Math.round((bb.maxX - r.x) * 100) / 100;
      r.dyMin = Math.round((bb.minY - r.y) * 100) / 100;
      r.dyMax = Math.round((bb.maxY - r.y) * 100) / 100;
    } else r.bbox = null;
  } catch (e) { r.err = String(e); }
  out.texts.push(r);
}
return out;
