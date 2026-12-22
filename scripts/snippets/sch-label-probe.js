// sch-label-probe.js — READ-ONLY probe.
//
// Two questions the annot-audit could not answer:
//   A. Are there NET LABEL primitives (sch_PrimitiveAttribute.createNetLabel) on the page,
//      separate from net FLAGS? They are the prime suspect for "一根导线放了多个网络名".
//      A net label is an Attribute primitive whose parent is NOT a component.
//   B. What library metadata does each part carry (Name / Manufacturer / Supplier / device
//      uuid)? That is the only honest source for restoring missing Value fields.
//
// Nothing is modified.

var out = { labels: [], labelProbe: {}, parts: [], err: [] };
var R = function (v) { return (v === null || v === undefined) ? v : Math.round(v * 10) / 10; };

// ---------------------------------------------------------------- A. net labels
// Attribute ids can only be reached per-parent, so walk every component, collect the
// attribute ids whose parent is that component, then diff against the global attribute set.
var compIds = [];
var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }
for (var i = 0; i < all.length; i++) {
  try { compIds.push(all[i].getState_PrimitiveId()); } catch (e) { }
}

// getAll(undefined) is documented as "Get all Property"; some builds require a parent.
var globals = null;
try {
  globals = await eda.sch_PrimitiveAttribute.getAll();
  out.labelProbe.getAllNoArg = Array.isArray(globals) ? globals.length : String(globals);
} catch (e) { out.labelProbe.getAllNoArg = 'throw: ' + String(e); }
if (!Array.isArray(globals)) {
  try {
    globals = await eda.sch_PrimitiveAttribute.getAll('');
    out.labelProbe.getAllEmpty = Array.isArray(globals) ? globals.length : String(globals);
  } catch (e) { out.labelProbe.getAllEmpty = 'throw: ' + String(e); }
}

var attrs = Array.isArray(globals) ? globals : [];
out.labelProbe.attributeObjects = attrs.length;

// Also enumerate per-component attribute ids and count them, so a non-empty global set
// can be sanity-checked.
var ownedIds = {};
var ownedCount = 0;
for (var ci = 0; ci < compIds.length; ci++) {
  var ids = [];
  try { ids = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(compIds[ci]) || []; } catch (e) { }
  for (var k = 0; k < ids.length; k++) { ownedIds[ids[k]] = true; ownedCount++; }
}
out.labelProbe.attributeIdsOwnedByComponents = ownedCount;

for (var a = 0; a < attrs.length; a++) {
  var at = attrs[a];
  var pid = null, par = null, key = null, val = null, ax = null, ay = null, vis = null;
  try { pid = at.getState_PrimitiveId(); } catch (e) { }
  try { par = at.getState_ParentPrimitiveId(); } catch (e) { }
  try { key = at.getState_Key(); } catch (e) { }
  try { val = at.getState_Value(); } catch (e) { }
  try { ax = at.getState_X(); } catch (e) { }
  try { ay = at.getState_Y(); } catch (e) { }
  try { vis = at.getState_ValueVisible(); } catch (e) { }

  // A net label is an attribute with no component parent, or one whose key is the net name
  // itself (EDA paints the net as the attribute's Value).
  var orphan = !par || !ownedIds[par];
  if (orphan) {
    out.labels.push({
      id: pid, parent: par, key: key, value: val, at: [R(ax), R(ay)], valueVisible: vis
    });
  }
}
out.labelProbe.orphanAttributeCount = out.labels.length;

// ---------------------------------------------------------------- B. part metadata
for (var pi = 0; pi < all.length; pi++) {
  var c = all[pi];
  var des = null, net = null;
  try { des = c.getState_Designator ? c.getState_Designator() : null; } catch (e) { }
  try { net = c.getState_Net ? c.getState_Net() : null; } catch (e) { }
  if (!des) continue;                                 // skip flags

  var rec = { des: des };
  try { rec.name = c.getState_Name ? c.getState_Name() : null; } catch (e) { }
  try { rec.manufacturer = c.getState_Manufacturer ? c.getState_Manufacturer() : null; } catch (e) { }
  try { rec.manufacturerId = c.getState_ManufacturerId ? c.getState_ManufacturerId() : null; } catch (e) { }
  try { rec.supplier = c.getState_Supplier ? c.getState_Supplier() : null; } catch (e) { }
  try { rec.supplierId = c.getState_SupplierId ? c.getState_SupplierId() : null; } catch (e) { }
  try { rec.symbol = c.getState_Symbol ? c.getState_Symbol() : null; } catch (e) { }
  try { rec.uniqueId = c.getState_UniqueId ? c.getState_UniqueId() : null; } catch (e) { }
  try { rec.addIntoBom = c.getState_AddIntoBom ? c.getState_AddIntoBom() : null; } catch (e) { }

  // every attribute key/value on this part, so we can see exactly what exists
  var kv = {};
  var aIds = [];
  try { aIds = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(c.getState_PrimitiveId()) || []; } catch (e) { }
  var objs = [];
  try { objs = aIds.length ? await eda.sch_PrimitiveAttribute.get(aIds) || [] : []; } catch (e) { }
  for (var o = 0; o < objs.length; o++) {
    var kk = null, vv = null;
    try { kk = objs[o].getState_Key(); } catch (e) { }
    try { vv = String(objs[o].getState_Value() === undefined ? '' : objs[o].getState_Value()); } catch (e) { }
    if (kk) kv[kk] = vv;
  }
  rec.attrKeys = Object.keys(kv);
  rec.attrs = kv;
  out.parts.push(rec);
}
out.parts.sort(function (u, v) { return String(u.des).localeCompare(String(v.des)); });

out.counts = { components: all.length, parts: out.parts.length, labels: out.labels.length };
return out;
