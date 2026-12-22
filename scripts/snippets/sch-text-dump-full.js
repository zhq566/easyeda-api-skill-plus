// sch-text-dump-full.js — READ-ONLY. Every style field of every free schematic text.
//
// WHY: sch_PrimitiveText.modify({alignMode:N}) does NOT store N. Measured on a live page:
//   asked 1 -> stored 5, asked 2 -> stored 9, asked 3..9 -> getState_AlignMode() undefined.
// create() by contrast round-trips 1..9 exactly. So relocating a text with modify() leaves
// its alignment unknowable, and the only reliable way to set an alignment is to delete the
// text and create() it again with the full style copied from this dump.
var out = { texts: [], err: [] };
var ts = [];
try { ts = await eda.sch_PrimitiveText.getAll() || []; } catch (e) { out.err.push('all ' + String(e)); }

for (var i = 0; i < ts.length; i++) {
  var t = ts[i], r = {};
  try { r.id = t.getState_PrimitiveId(); } catch (e) { }
  try { r.content = t.getState_Content(); } catch (e) { r.content = null; }
  try { r.x = t.getState_X(); } catch (e) { }
  try { r.y = t.getState_Y(); } catch (e) { }
  try { r.rotation = t.getState_Rotation(); } catch (e) { }
  try { r.textColor = t.getState_TextColor(); } catch (e) { }
  try { r.fontName = t.getState_FontName(); } catch (e) { }
  try { r.fontSize = t.getState_FontSize(); } catch (e) { }
  try { r.bold = t.getState_Bold(); } catch (e) { }
  try { r.italic = t.getState_Italic(); } catch (e) { }
  try { r.underLine = t.getState_UnderLine(); } catch (e) { }
  try { r.alignMode = t.getState_AlignMode(); } catch (e) { r.alignMode = null; }
  out.texts.push(r);
}
return out;
