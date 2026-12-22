// sch-nettag-probe.js — READ-ONLY. Find WHERE net names are actually painted.
//
// WHY: the earlier label probe diffed only COMPONENT-owned attributes and concluded there were
// zero net labels. format/schematic/wire.md shows a WIRE carries its net as an ATTR child:
//   { type:'ATTR', parentId:<wireId>, key:'NET', value:'GND', keyVisible, valueVisible, positionX, positionY }
// A visible NET attribute IS the net name painted on the wire. So the "several 28V on one wire"
// report almost certainly means one wire owns several NET attributes (or one attribute that is
// rendered once per segment).
//
// For every wire: list its attributes with key/value/visibility/position/rotation/fontSize.
// Also flag duplicate (wire, net) attribute groups and count visible tags per net.

var out = { wireAttrs: [], visible: [], dupOnWire: [], perNet: {}, counts: {}, err: [] };

var wires = [];
try { wires = (await eda.sch_PrimitiveWire.getAll()) || []; } catch (e) { out.err.push('wire ' + String(e)); }

for (var i = 0; i < wires.length; i++) {
  var w = wires[i];
  var id = w.getState_PrimitiveId();
  var line = null, net = null;
  try { line = w.getState_Line(); } catch (e) { }
  try { net = w.getState_Net(); } catch (e) { }

  var ids = [];
  try { ids = (await eda.sch_PrimitiveAttribute.getAllPrimitiveId(id)) || []; } catch (e) { }
  if (ids.length === 0) continue;

  var attrs = [];
  try { attrs = (ids.length ? await eda.sch_PrimitiveAttribute.get(ids) : []) || []; } catch (e) { }

  var rec = { wire: id, net: net, line: line, attrs: [] };
  for (var a = 0; a < attrs.length; a++) {
    var A = attrs[a];
    var g = function (f) { try { return A[f](); } catch (e) { return null; } };
    var item = {
      id: A.getState_PrimitiveId(),
      key: g('getState_Key'),
      value: g('getState_Value'),
      keyVisible: g('getState_KeyVisible'),
      valueVisible: g('getState_ValueVisible'),
      x: g('getState_X'),
      y: g('getState_Y'),
      rotation: g('getState_Rotation'),
      fontSize: g('getState_FontSize'),
      alignMode: g('getState_AlignMode')
    };
    rec.attrs.push(item);
    if (item.key === 'NET') {
      if (item.valueVisible) out.visible.push({ wire: id, attr: item.id, net: item.value, x: item.x, y: item.y, fs: item.fontSize, rot: item.rotation });
      var k = String(item.value);
      out.perNet[k] = (out.perNet[k] || 0) + 1;
    }
  }
  out.wireAttrs.push(rec);
  var nets = rec.attrs.filter(function (t) { return t.key === 'NET'; });
  if (nets.length > 1) out.dupOnWire.push({ wire: id, net: net, n: nets.length, values: nets.map(function (t) { return t.value; }) });
}

out.counts = {
  wires: wires.length,
  wiresWithAttrs: out.wireAttrs.length,
  netAttrsVisible: out.visible.length,
  netAttrsTotal: Object.keys(out.perNet).reduce(function (s, k) { return s + out.perNet[k]; }, 0),
  dupOnWire: out.dupOnWire.length,
  nets: Object.keys(out.perNet).length
};
return out;
