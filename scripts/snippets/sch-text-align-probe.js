// sch-text-align-probe.js — MEASURE what sch_PrimitiveText.modify({alignMode:N}) actually stores.
// READ-ONLY in effect: every probe text is deleted before returning.
//
// WHY: writing alignMode 2 (LEFT_MIDDLE) to a live title read back as 9 (RIGHT_BOTTOM).
// Either modify() remaps the enum, or getState_AlignMode() does not report the enum at all.
// Guessing here silently paints every relocated text to the LEFT of its anchor, i.e. outside
// its frame — the exact bug the relocation was meant to fix.
var res = { create: [], modify: [], err: [] };
var AX = 1600, AY = 20;
var ids = [];

for (var a = 1; a <= 9; a++) {
  try {
    var t = await eda.sch_PrimitiveText.create(AX, AY, 'M', 0, null, null, 40, false, false, false, a);
    ids.push(t.getState_PrimitiveId());
    res.create.push({ asked: a, got: t.getState_AlignMode(), x: t.getState_X(), y: t.getState_Y() });
  } catch (e) { res.err.push('create ' + a + ' ' + String(e)); }
}

for (var b = 1; b <= 9; b++) {
  try {
    var p = await eda.sch_PrimitiveText.get(ids[0]);
    await eda.sch_PrimitiveText.modify(ids[0], { alignMode: b });
    var q = await eda.sch_PrimitiveText.get(ids[0]);
    res.modify.push({ asked: b, got: q.getState_AlignMode() });
  } catch (e) { res.err.push('modify ' + b + ' ' + String(e)); }
}

try { await eda.sch_PrimitiveText.delete(ids); } catch (e) { res.err.push('delete ' + String(e)); }
try { res.leftover = (await eda.sch_PrimitiveText.getAll()).length; } catch (e) { res.leftover = -1; }
return res;
