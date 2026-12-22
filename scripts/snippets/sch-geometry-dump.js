// Dump the full live geometry of the active schematic page.
//
// Output shape (consumed by ../../sch-geometry-audit.mjs):
//   { parts:[{id,des,name,x,y,rot,net,pins:[{n,nm,x,y,rot,nc}]}],
//     wires:[{id,line:[[x1,y1,x2,y2],...],net}],
//     texts:[{id,x,y,txt}],
//     rects:[{id,x,y,width,height,negY}],
//     flags:[{id,net,x,y}],
//     drc, err[] }
//
// IMPORTANT: `getState_PrimitiveType()` returns the string "Component" for net flags too,
// so it CANNOT be used to separate symbols from power/ground flags. Net flags are
// identified here by the absence of a designator plus a non-empty net name.
//
// IMPORTANT — RECTANGLE Y IS STORED MIRRORED (measured, undocumented). `sch_PrimitiveRectangle`
// has NO getState_X()/getState_Y(); the origin is getState_TopLeftX()/getState_TopLeftY(), and
// that stored TopLeftY is the NEGATIVE of the Y the box actually renders at:
//     render span = [-(TopLeftY + height), -TopLeftY]
//     create(x, Y, w, h)        draws [Y-h, Y], persists TopLeftY = -Y
//     modify(id, {topLeftY: V}) persists V verbatim, draws [-(V+h), -V]
// Components and texts are NOT mirrored — their getState_Y() is already render-space. Comparing
// a raw stored TopLeftY against component Y is meaningless and is what made an earlier version of
// this dump report every frame as enclosing everything.
//
// Therefore `rects[]` carries BOTH:
//   x, y, width, height  — raw stored values (unchanged shape, kept for older consumers)
//   render: {x1,y1,x2,y2} — the box as it is actually DRAWN; use THIS for containment tests
//   negY                  — true when the raw TopLeftY is negative. It is NOT an error flag: a
//                           correctly placed frame normally has negative stored TopLeftY.
var out = { parts: [], wires: [], texts: [], rects: [], flags: [], drc: null, err: [] };
var out = { parts: [], wires: [], texts: [], rects: [], flags: [], drc: null, err: [] };

try { out.drc = await eda.sch_Drc.check(false, false, true); } catch (e) { out.err.push('drc ' + String(e)); }

var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll(); } catch (e) { out.err.push('compAll ' + String(e)); }

for (var i = 0; i < all.length; i++) {
  var c = all[i];
  var id = c.getState_PrimitiveId();
  var des = c.getState_Designator ? c.getState_Designator() : null;
  var net = c.getState_Net ? c.getState_Net() : null;
  var rec = {
    id: id,
    des: des || null,
    name: c.getState_Name ? c.getState_Name() : null,
    x: c.getState_X(),
    y: c.getState_Y(),
    rot: c.getState_Rotation ? c.getState_Rotation() : null,
    net: net || '',
    pins: []
  };
  try {
    var pl = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    rec.pins = (pl || []).map(function (p) {
      return { n: p.pinNumber, nm: p.pinName, x: p.x, y: p.y, rot: p.rotation, nc: p.noConnected };
    });
  } catch (e) { out.err.push('pins ' + id + ' ' + String(e)); }

  if (!des && rec.net) out.flags.push({ id: id, net: rec.net, x: rec.x, y: rec.y, name: rec.name });
  else out.parts.push(rec);
}

try {
  var ws = await eda.sch_PrimitiveWire.getAll();
  out.wires = (ws || []).map(function (w) {
    return { id: w.getState_PrimitiveId(), line: w.getState_Line(), net: w.getState_Net() };
  });
} catch (e) { out.err.push('wireAll ' + String(e)); }

try {
  var ts = await eda.sch_PrimitiveText.getAll();
  out.texts = (ts || []).map(function (t) {
    return { id: t.getState_PrimitiveId(), x: t.getState_X(), y: t.getState_Y(), txt: t.getState_Content ? t.getState_Content() : null };
  });
} catch (e) { out.err.push('textAll ' + String(e)); }

try {
  var rs = await eda.sch_PrimitiveRectangle.getAll();
  out.rects = (rs || []).map(function (r) {
    var x = r.getState_TopLeftX ? r.getState_TopLeftX() : null;
    var y = r.getState_TopLeftY ? r.getState_TopLeftY() : null;
    var w = r.getState_Width ? r.getState_Width() : null;
    var h = r.getState_Height ? r.getState_Height() : null;
    // stored -> render conversion; see the header note
    var render = null;
    if (x !== null && y !== null && w !== null && h !== null) {
      render = { x1: x, y1: -(y + h), x2: x + w, y2: -y };
    }
    return {
      id: r.getState_PrimitiveId(),
      x: x,
      y: y,
      width: w,
      height: h,
      render: render,
      negY: (y !== null && y < 0)
    };
  });
} catch (e) { out.err.push('rectAll ' + String(e)); }

return out;
