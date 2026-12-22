// Attach a short stub wire to every net flag that has none.
//
// WHY: a net flag (power/ground symbol) that does not touch any wire produces
// exactly ONE DRC fatalError. This is not documented anywhere in the API; it was
// found by controlled experiment — deleting such a flag decremented the
// fatalError count by 1, and adding a 5-unit stub under it decremented it by 1.
// This is also what happens silently after `sch_PrimitiveWire.delete()` on all
// wires: the anchors vanish, `create()` refuses to recreate zero-length ones, and
// the page ends up with a fatalError per orphaned flag.
//
// EDIT `STUBS` below. Each entry: { flag: <component primitive id>, net, from:[x,y], to:[x,y] }
// Keep the stub 5 units long and point it AWAY from the component body, otherwise
// it will overlap the symbol graphic. Run `sch-geometry-dump.js` first and feed
// the dump to `../../sch-geometry-audit.mjs` to get the exact flag coordinates.
var STUBS = [
  // { flag: '41fc9ae63ed50013', net: 'GND', from: [1105, 620], to: [1105, 615] }
];

var out = { deletes: [], creates: [], drcBefore: null, drcAfter: null, err: [] };

try { out.drcBefore = await eda.sch_Drc.check(false, false, true); } catch (e) { out.err.push('drcBefore ' + String(e)); }

for (var i = 0; i < STUBS.length; i++) {
  var s = STUBS[i];
  try {
    var r = await eda.sch_PrimitiveWire.create([s.from[0], s.from[1], s.to[0], s.to[1]], s.net);
    out.creates.push({ net: s.net, id: r, ok: !!r });
  } catch (e) {
    out.err.push('create ' + s.net + ' ' + String(e));
  }
}

// DRC counts settle asynchronously; read once, then read again on the next run
// (or after a save) instead of trusting a single immediate read.
try {
  eda.sch_Document.save();
  out.saved = true;
} catch (e) { out.err.push('save ' + String(e)); }

try { out.drcAfter = await eda.sch_Drc.check(false, false, true); } catch (e) { out.err.push('drcAfter ' + String(e)); }

return out;
