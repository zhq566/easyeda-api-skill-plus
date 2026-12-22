// sch-flag-context.js — READ-ONLY. For every net flag, find what it is anchored to
// (wire endpoint / pin) and which part bodies sit near it. Needed to move a flag
// WITHOUT breaking connectivity: a flag must stay on a wire or a pin.
var out = { flags: [], parts: [], err: [] };
var R = function (v) { return v === null || v === undefined ? v : Math.round(v * 10) / 10; };

function eq(a, b) { return Math.abs(a - b) <= 2; }

var comps = [], wires = [];
try { comps = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }
try { wires = await eda.sch_PrimitiveWire.getAll() || []; } catch (e) { out.err.push('wire ' + String(e)); }

// parts with pin coordinates
for (var i = 0; i < comps.length; i++) {
  var c = comps[i];
  var des = null, net = null;
  try { des = c.getState_Designator ? c.getState_Designator() : null; } catch (e) { }
  try { net = c.getState_Net ? c.getState_Net() : null; } catch (e) { }
  if (!des) continue;
  var pins = [];
  try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) || []; } catch (e) { }
  var pl = [];
  for (var p = 0; p < pins.length; p++) pl.push([R(pins[p].x), R(pins[p].y), pins[p].number || pins[p].name || '']);
  out.parts.push({
    des: des, at: [R(c.getState_X()), R(c.getState_Y())],
    rot: c.getState_Rotation ? c.getState_Rotation() : 0,
    pins: pl
  });
}

// flag -> touching wires + nearest part pins
for (var j = 0; j < comps.length; j++) {
  var f = comps[j];
  var fd = null, fn = null;
  try { fd = f.getState_Designator ? f.getState_Designator() : null; } catch (e) { }
  try { fn = f.getState_Net ? f.getState_Net() : null; } catch (e) { }
  if (fd || !fn) continue;
  var fx = R(f.getState_X()), fy = R(f.getState_Y());

  var touchW = [];
  for (var w = 0; w < wires.length; w++) {
    var ln = wires[w].getState_Line ? wires[w].getState_Line() : null;
    if (!ln || ln.length < 4) continue;
    // endpoint (first and last pair) match
    var n = ln.length;
    var p0 = [ln[0], ln[1]], p1 = [ln[n - 2], ln[n - 1]];
    if ((eq(p0[0], fx) && eq(p0[1], fy)) || (eq(p1[0], fx) && eq(p1[1], fy))) {
      touchW.push({ id: wires[w].getState_PrimitiveId(), net: wires[w].getState_Net ? wires[w].getState_Net() : null, line: ln });
    }
  }

  // nearest part pin
  var near = null, best = 1e9;
  for (var q = 0; q < out.parts.length; q++) {
    var P = out.parts[q];
    for (var r = 0; r < P.pins.length; r++) {
      var d = Math.abs(P.pins[r][0] - fx) + Math.abs(P.pins[r][1] - fy);
      if (d < best) { best = d; near = { des: P.des, pin: P.pins[r][2], at: [P.pins[r][0], P.pins[r][1]] }; }
    }
  }

  out.flags.push({
    id: f.getState_PrimitiveId(), net: fn, at: [fx, fy],
    rotation: f.getState_Rotation ? f.getState_Rotation() : 0,
    touchWires: touchW, nearestPin: near, nearestPinDist: R(best)
  });
}
out.flags.sort(function (a, b) { return a.net.localeCompare(b.net) || a.at[0] - b.at[0]; });
out.counts = { flags: out.flags.length, parts: out.parts.length, wires: wires.length };
return out;
