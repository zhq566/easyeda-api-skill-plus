// Reposition / hide component attribute text so the drawing is legible.
//
// WHAT WAS WRONG
//   Every component carries a `Name` attribute whose value is a formula: `={Value}` or
//   `={Manufacturer Part}`. On the canvas that formula resolves to the real text, so a part
//   with a long MPN paints a long string to the right of its symbol. In a tightly packed
//   module those strings run into the neighbouring symbols' designators.
//
// WHAT THIS DOES
//   1. Hides `Name` attributes that resolve to a manufacturer part number. The MPN belongs
//      in the BOM, not on the schematic — this is the standard drawing convention and it is
//      also what removes 10 of the 14 label collisions.
//   2. Moves the `Name` label of the vertically stacked resistors R2/R3/R6 to the left of
//      their symbol, because at a 20-unit pitch each resistor's value label lands exactly on
//      the designator of the resistor above it.
//
// API NOTES
//   `eda.sch_PrimitiveAttribute.modify(id, { x, y, valueVisible, keyVisible, alignMode })`
//   accepts position and visibility. Unlike `sch_PrimitiveRectangle.create`, attribute
//   modify does NOT flip Y — values are stored verbatim. Always read back to confirm.

var HIDE_MPN = true;                     // hide "={Manufacturer Part}" name labels
// [x, y] for the Name/value label of the listed designators. Rationale per entry:
//   R2/R3/R6  stacked at a 20-unit pitch, each value label landed on the designator above it
//             -> moved 48 units to the left of the symbol column
//   R8        value label grazed R5's value label and U2's designator -> lifted 12 above
//   C24       value label grazed C25 designator on the same baseline -> lifted 17 above
var MOVE_TO = {
  R2: [712, 560], R3: [712, 540], R6: [712, 520],
  R8: [862, 458], C24: [1165, 118]
};
var out = { hidden: [], moved: [], verify: [], counts: {}, err: [] };

var comps = [];
try { comps = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }

for (var i = 0; i < comps.length; i++) {
  var c = comps[i];
  var des = c.getState_Designator ? c.getState_Designator() : null;
  if (!des) continue;                                    // part designators only, skip net flags
  var cid = c.getState_PrimitiveId();
  var ids = [];
  try { ids = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(cid) || []; } catch (e) { out.err.push('ids ' + des); continue; }
  var attrs = [];
  try { attrs = await eda.sch_PrimitiveAttribute.get(ids) || []; } catch (e) { out.err.push('get ' + des); continue; }

  for (var a = 0; a < attrs.length; a++) {
    var at = attrs[a];
    var key = at.getState_Key ? at.getState_Key() : null;
    var val = at.getState_Value ? String(at.getState_Value() || '') : '';
    if (key !== 'Name') continue;
    var aid = at.getState_PrimitiveId();

    if (HIDE_MPN && val.indexOf('Manufacturer Part') >= 0) {
      try {
        await eda.sch_PrimitiveAttribute.modify(aid, { valueVisible: false });
        out.hidden.push(des + '  "' + val + '"');
      } catch (e) { out.err.push('hide ' + des + ' ' + String(e)); }
      continue;
    }
    if (MOVE_TO[des]) {
      var t = MOVE_TO[des];
      try {
        await eda.sch_PrimitiveAttribute.modify(aid, { x: t[0], y: t[1] });
        out.moved.push(des + ' -> ' + t[0] + ',' + t[1]);
      } catch (e) { out.err.push('move ' + des + ' ' + String(e)); }
    }
  }
}

// ------------------------------------------------------------------ verify
for (var k = 0; k < comps.length; k++) {
  var d2 = comps[k].getState_Designator ? comps[k].getState_Designator() : null;
  if (!d2) continue;
  if (!MOVE_TO[d2] && !(HIDE_MPN && out.hidden.some(function (h) { return h.indexOf(d2 + ' ') === 0; }))) continue;
  var ids2 = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(comps[k].getState_PrimitiveId());
  var at2 = await eda.sch_PrimitiveAttribute.get(ids2);
  for (var b = 0; b < at2.length; b++) {
    if (at2[b].getState_Key() !== 'Name') continue;
    out.verify.push({
      des: d2,
      value: String(at2[b].getState_Value() || ''),
      x: at2[b].getState_X ? at2[b].getState_X() : null,
      y: at2[b].getState_Y ? at2[b].getState_Y() : null,
      valueVisible: at2[b].getState_ValueVisible ? at2[b].getState_ValueVisible() : 'n/a'
    });
  }
}

out.counts = { hidden: out.hidden.length, moved: out.moved.length, verify: out.verify.length };
return out;
