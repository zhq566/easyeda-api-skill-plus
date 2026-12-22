// sch-values-formula-restore.js — undo the over-broad Name fallback from sch-values-apply.js.
//
// WHY: 16 parts carry Name="={Manufacturer Part}", a DYNAMIC formula that already paints the real
// MPN (e.g. R12 -> 0805W8F1003T5E). They were never blank, so they never needed a repair. The
// apply step wrote a literal string into those Name attributes, which destroys the formula and
// freezes the text at whatever the table said. This snippet puts the formula back.
//
// U1 is deliberately NOT in the list: its Name was the empty string and it has no Value attribute,
// so a literal part number is the only thing that can paint there.
//
// SAFE TO RE-RUN: it only writes when the current Name is NOT already the formula.

var RESTORE = [
  'D2', 'D3', 'D4', 'D5', 'D6', 'D7',
  'F1', 'J1', 'J2', 'J3', 'L1', 'SW1',
  'U2', 'U3', 'U4', 'U5'
];

var FORMULA = '={Manufacturer Part}';

var out = { restored: [], already: [], missing: [], err: [] };

var all = [];
try { all = (await eda.sch_PrimitiveComponent.getAll()) || []; } catch (e) { out.err.push('comp ' + String(e)); }

for (var i = 0; i < all.length; i++) {
  var c = all[i];
  var des = null;
  try { des = c.getState_Designator ? c.getState_Designator() : null; } catch (e) { }
  if (!des || RESTORE.indexOf(des) < 0) continue;

  var aIds = [];
  try { aIds = (await eda.sch_PrimitiveAttribute.getAllPrimitiveId(c.getState_PrimitiveId())) || []; } catch (e) { }
  var attrs = [];
  try { attrs = aIds.length ? (await eda.sch_PrimitiveAttribute.get(aIds)) || [] : []; } catch (e) { }

  var nameAttr = null, nameNow = null;
  for (var a = 0; a < attrs.length; a++) {
    var k = null;
    try { k = attrs[a].getState_Key(); } catch (e) { }
    if (k === 'Name') { nameAttr = attrs[a]; try { nameNow = attrs[a].getState_Value(); } catch (e) { } }
  }

  if (!nameAttr) { out.missing.push(des); continue; }
  if (nameNow === FORMULA) { out.already.push(des); continue; }

  try {
    await eda.sch_PrimitiveAttribute.modify(nameAttr.getState_PrimitiveId(), { value: FORMULA });
    out.restored.push({ des: des, from: nameNow, to: FORMULA });
  } catch (e) {
    out.err.push('modify ' + des + ' ' + String(e));
  }
}

out.counts = {
  components: all.length,
  restored: out.restored.length,
  already: out.already.length,
  missing: out.missing.length,
  err: out.err.length
};
return out;
