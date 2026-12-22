// sch-flag-rename-fix.js — restore the net name of a power flag that was MOVED.
//
// WHY: sch_PrimitiveComponent.get() -> toAsync() -> setState_X/Y -> done() re-materialises the
// component from its library device. The generic power symbol (Device "Power-5V") comes back with
// its default Name, so moving a flag that had been renamed by hand silently renames the whole net
// (3V3 became +5V and every 3V3 pin joined the +5V net in the netlist).
// Positions are already correct here; only the two name attributes and one stub polyline are fixed.
var FIX = [
  { flag: '798c80e352a796ec', net: '3V3', attrName: 'd2f8d21c8eb23ff0', attrGlobal: 'b6913df9504b462d' }
];
var WIRE = [{ id: 'd20eed982ce5a424', line: [930, 675, 930, 707] }];
var out = { attrs: [], wires: [], err: [] };

for (var i = 0; i < FIX.length; i++) {
  try {
    await eda.sch_PrimitiveAttribute.modify(FIX[i].attrName, { value: FIX[i].net, valueVisible: true });
    out.attrs.push({ id: FIX[i].attrName, key: 'Name', to: FIX[i].net });
  } catch (e) { out.err.push('name ' + FIX[i].attrName + ' ' + String(e)); }
  try {
    await eda.sch_PrimitiveAttribute.modify(FIX[i].attrGlobal, { value: FIX[i].net });
    out.attrs.push({ id: FIX[i].attrGlobal, key: 'Global Net Name', to: FIX[i].net });
  } catch (e) { out.err.push('global ' + FIX[i].attrGlobal + ' ' + String(e)); }
}

for (var k = 0; k < WIRE.length; k++) {
  try {
    var ws = await eda.sch_PrimitiveWire.get([WIRE[k].id]);
    var w0 = ws && ws[0];
    if (!w0) { out.err.push('wire missing ' + WIRE[k].id); continue; }
    var aw = w0.toAsync();
    aw.setState_Line(WIRE[k].line);
    aw.done();
    out.wires.push({ id: WIRE[k].id, line: WIRE[k].line });
  } catch (e) { out.err.push('wire ' + WIRE[k].id + ' ' + String(e)); }
}

out.counts = { attrs: out.attrs.length, wires: out.wires.length, err: out.err.length };
return out;
