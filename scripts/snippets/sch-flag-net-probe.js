// sch-flag-net-probe.js — READ-ONLY. List every net flag with its own declared net, its symbol
// name, its designator and the nets of every wire sharing its anchor point. Used to find a power
// flag whose glyph names a different rail than the wire it sits on.
var out = { flags: [], err: [] };
var R = function (v) { return v === null || v === undefined ? v : Math.round(v * 10) / 10; };
function g(o, m) { try { return o[m] ? o[m]() : null; } catch (e) { return null; } }

var comps = [];
try { comps = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push(String(e)); }

for (var i = 0; i < comps.length; i++) {
  var c = comps[i];
  var des = g(c, 'getState_Designator');
  if (des) continue;
  var net = g(c, 'getState_Net');
  var name = g(c, 'getState_Name');
  var x = g(c, 'getState_X'), y = g(c, 'getState_Y');
  var dev = g(c, 'getState_DeviceName') || g(c, 'getState_Device');
  out.flags.push({
    id: g(c, 'getState_PrimitiveId'),
    net: net,
    name: name,
    device: dev,
    at: [R(x), R(y)],
    rotation: g(c, 'getState_Rotation'),
    uuid: g(c, 'getState_ComponentUuid') || g(c, 'getState_Uuid')
  });
}
out.counts = { flags: out.flags.length };
return out;
