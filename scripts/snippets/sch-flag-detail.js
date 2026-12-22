// sch-flag-detail.js — READ-ONLY. Per net flag: declared net, own attributes, symbol identity,
// and the exact wire endpoints that touch it. Used to tell a genuinely wrong power symbol from a
// flag that merely inherited a name from the wire tag underneath it.
var out = { flags: [], stubs: [], err: [] };
var R = function (v) { return v === null || v === undefined ? v : Math.round(v * 100) / 100; };
function g(o, m) { try { return o[m] ? o[m]() : null; } catch (e) { return null; } }

var comps = [];
try { comps = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }

for (var i = 0; i < comps.length; i++) {
  var c = comps[i];
  if (g(c, 'getState_Designator')) continue;
  var id = g(c, 'getState_PrimitiveId');
  var attrs = [];
  try {
    var aids = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(id) || [];
    if (aids.length) {
      var list = await eda.sch_PrimitiveAttribute.get(aids) || [];
      for (var k = 0; k < list.length; k++) {
        var a = list[k];
        attrs.push({
          id: g(a, 'getState_PrimitiveId'), key: g(a, 'getState_Key'), value: g(a, 'getState_Value'),
          keyVisible: g(a, 'getState_KeyVisible'), valueVisible: g(a, 'getState_ValueVisible'),
          x: R(g(a, 'getState_X')), y: R(g(a, 'getState_Y'))
        });
      }
    }
  } catch (e) { out.err.push('attr ' + String(e)); }
  out.flags.push({
    id: id, net: g(c, 'getState_Net'), name: g(c, 'getState_Name'),
    at: [R(g(c, 'getState_X')), R(g(c, 'getState_Y'))],
    rotation: g(c, 'getState_Rotation'),
    symbol: g(c, 'getState_SymbolName') || g(c, 'getState_Device') || g(c, 'getState_DeviceName'),
    attrs: attrs
  });
}

// every wire that is short (a stub) with its exact point list
var wires = [];
try { wires = await eda.sch_PrimitiveWire.getAll() || []; } catch (e) { out.err.push('wire ' + String(e)); }
for (var w = 0; w < wires.length; w++) {
  var ln = g(wires[w], 'getState_Line') || [];
  if (ln.length > 8) continue;
  var xs = [], ys = [];
  for (var p = 0; p < ln.length; p += 2) { xs.push(ln[p]); ys.push(ln[p + 1]); }
  var span = Math.max(Math.max.apply(null, xs) - Math.min.apply(null, xs), Math.max.apply(null, ys) - Math.min.apply(null, ys));
  if (span > 40) continue;
  out.stubs.push({ id: g(wires[w], 'getState_PrimitiveId'), net: g(wires[w], 'getState_Net'), line: ln, pts: ln.length / 2, span: R(span) });
}
out.counts = { flags: out.flags.length, stubs: out.stubs.length };
return out;
