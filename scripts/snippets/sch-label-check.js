// Dump every attribute (Designator / Value / Name / ...) of every component, with its
// geometry, then compute label-box overlaps.
//
// WHY: a schematic can pass a symbol-box collision test and still look broken, because the
// thing that visually overlaps is the text: designator, value, extra properties. Attributes
// are separate primitives (`eda.sch_PrimitiveAttribute`) positioned independently of the
// symbol, so they must be checked and can be nudged on their own.
//
// Label extent has no bbox API either, so width is estimated as
//   text.length * fontSize * 0.62   (typical monospace-ish CJK/Latin mix)
// and height as fontSize. Good enough to find collisions and clearances.
//
// TRAP: getState_FontSize() returns null on most attributes and a sub-unit number
// (~0.0675) on others, depending on how the symbol was authored. Using it raw collapses
// every label box to a point and reports zero overlaps on a page that is visibly a mess.
// Anything below 2 is treated as the default 10, which is what the canvas actually draws.

var DEF_FS = 10;
var out = { labels: [], overlaps: [], counts: {}, err: [] };
var R = function (v) { return Math.round(v * 10) / 10; };
function fs(v) { return (typeof v === 'number' && v >= 2) ? v : DEF_FS; }

function tw(s, f) { return Math.max(String(s || '').length, 1) * f * 0.62; }
function mk(s, x, y, f, owner, key) {
  var w = tw(s, f), h = f;
  // attributes are anchored at their x,y (align modes vary); use a symmetric box
  return { owner: owner, key: key, text: String(s), x: R(x), y: R(y), fs: f,
           x1: R(x - w / 2), y1: R(y - h / 2), x2: R(x + w / 2), y2: R(y + h / 2) };
}
function hit(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2; }

var comps = [];
try { comps = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }

for (var i = 0; i < comps.length; i++) {
  var c = comps[i];
  var des = c.getState_Designator ? c.getState_Designator() : null;
  var net = c.getState_Net ? c.getState_Net() : null;
  if (!des) continue;                       // skip net flags, their label IS the flag glyph
  var cid = c.getState_PrimitiveId();
  var ids = [];
  try { ids = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(cid) || []; } catch (e) { out.err.push('ids ' + des + ' ' + String(e)); continue; }
  if (!ids.length) continue;
  var attrs = [];
  try { attrs = await eda.sch_PrimitiveAttribute.get(ids) || []; } catch (e) { out.err.push('get ' + des + ' ' + String(e)); continue; }
  for (var a = 0; a < attrs.length; a++) {
    var at = attrs[a];
    var key = at.getState_Key ? at.getState_Key() : null;
    var val = at.getState_Value ? at.getState_Value() : null;
    if (!key) continue;
    // only the visible text primitives matter for readability
    if (key !== 'Designator' && key !== 'Value' && key !== 'Name') continue;
    // TRAP: there is no getState_Visible(). Visibility is split into getState_ValueVisible()
    // and getState_KeyVisible(). A hidden value still has real x/y, so without this check the
    // checker keeps reporting collisions for labels that are no longer drawn.
    if (at.getState_ValueVisible && at.getState_ValueVisible() === false) continue;
    var ax = at.getState_X ? at.getState_X() : null;
    var ay = at.getState_Y ? at.getState_Y() : null;
    var fsz = fs(at.getState_FontSize ? at.getState_FontSize() : null);
    if (ax === null || ay === null) continue;
    out.labels.push(mk(val, ax, ay, fsz, des, key));
  }
}

for (var m = 0; m < out.labels.length; m++) {
  for (var n = m + 1; n < out.labels.length; n++) {
    var A = out.labels[m], B = out.labels[n];
    if (A.owner === B.owner) continue;      // a component's own des+value may sit side by side
    if (hit(A, B)) {
      out.overlaps.push({
        a: A.owner + '.' + A.key + ' "' + A.text + '"',
        b: B.owner + '.' + B.key + ' "' + B.text + '"',
        ov: [R(Math.min(A.x2, B.x2) - Math.max(A.x1, B.x1)), R(Math.min(A.y2, B.y2) - Math.max(A.y1, B.y1))],
        aAt: [A.x, A.y], bAt: [B.x, B.y]
      });
    }
  }
}
out.overlaps.sort(function (u, v) { return (v.ov[0] * v.ov[1]) - (u.ov[0] * u.ov[1]); });

out.counts = { components: comps.length, labels: out.labels.length, overlaps: out.overlaps.length };
return out;
