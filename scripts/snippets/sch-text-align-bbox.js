// PROBE: measure the TRUE rendered bbox of a text for each alignMode 1..9.
//
// getState_AlignMode() is unreliable after create():
//   - the returned handle echoes the INPUT value (asked 2 -> 2)
//   - once the model settles, getAll() reports a different packed number (asked 2 -> 4)
// So neither the enum table nor getState_AlignMode can tell us what is drawn.
//
// eda.sch_Primitive.getPrimitivesBBox([id]) returns the real drawn extent:
//   { minX, minY, maxX, maxY }
// Anchor is (AX, AY); every probe uses the same string and font size, so the ink
// W and H are constant across rows and only the anchor CONVENTION varies.
var AX = 3000, AY = 2000, FS = 40, TXT = 'MMMMM';

var res = { ax: AX, ay: AY, fs: FS, txt: TXT, rows: [], err: [] };

for (var a = 1; a <= 9; a++) {
  var id = null;
  try {
    var t = await eda.sch_PrimitiveText.create(AX, AY, TXT, 0, '#FF0000', null, FS, false, false, false, a);
    id = t.getState_PrimitiveId();
    var echo = t.getState_AlignMode();

    var bb = await eda.sch_Primitive.getPrimitivesBBox([id]);
    var settled = null;
    var arr = (await eda.sch_PrimitiveText.getAll()) || [];
    for (var k = 0; k < arr.length; k++) {
      if (arr[k].getState_PrimitiveId() === id) settled = arr[k].getState_AlignMode();
    }

    res.rows.push({
      asked: a, echo: echo, settled: settled,
      minX: bb && bb.minX, maxX: bb && bb.maxX,
      minY: bb && bb.minY, maxY: bb && bb.maxY,
      w: bb ? Math.round((bb.maxX - bb.minX) * 100) / 100 : null,
      h: bb ? Math.round((bb.maxY - bb.minY) * 100) / 100 : null,
      dxMin: bb ? Math.round((bb.minX - AX) * 100) / 100 : null,
      dxMax: bb ? Math.round((bb.maxX - AX) * 100) / 100 : null,
      dyMin: bb ? Math.round((bb.minY - AY) * 100) / 100 : null,
      dyMax: bb ? Math.round((bb.maxY - AY) * 100) / 100 : null
    });
  } catch (e) { res.err.push('a' + a + ' ' + String(e)); }
  if (id) { try { await eda.sch_PrimitiveText.delete(id); } catch (e) { } }
}
try { res.leftover = ((await eda.sch_PrimitiveText.getAll()) || []).length; } catch (e) { }
return res;
