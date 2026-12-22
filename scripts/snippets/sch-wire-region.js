/*
 * sch-wire-region.js — enumerate schematic wires inside a coordinate window.
 *
 * WHY: you cannot delete a wire by exact coordinate match. EasyEDA auto-merges
 * collinear / overlapping / back-tracking wire primitives into ONE multi-point
 * polyline, e.g. [1155,840, 1155,870, 1120,870, 1155,870]. So before removing a
 * stray stub you must:
 *   1) enumerate wires with sch_PrimitiveWire.getAll(),
 *   2) read getState_Line() and pick the primitive by region,
 *   3) delete by getState_PrimitiveId().
 * This snippet does steps 1-2 and prints ids, nets and full polylines.
 *
 * Tip: a polyline that merely PASSES THROUGH a pin coordinate still shorts that
 * pin to the wire's net. That is exactly how a GND stub running along y=880
 * shorted U5.2 (VOUT, 3V3) to GND.
 */
const out = { region: null, count: 0, wires: [] };

// --- EDIT these
const PAGE_UUID = '02896e810e05af13';
const X1 = 990, X2 = 1210, Y1 = 820, Y2 = 950;
const MATCH = 'any'; // 'any' = any vertex inside | 'all' = whole wire inside

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const flat = (v) => {
	if (!Array.isArray(v)) return [];
	if (v.length && Array.isArray(v[0])) return v.flatMap((s) => s); // [[x1,y1,x2,y2],...]
	return v.slice();                                                // [x1,y1,x2,y2,...]
};

if (PAGE_UUID) {
	await eda.dmt_EditorControl.openDocument(PAGE_UUID);
	await wait(600);
}

const all = await eda.sch_PrimitiveWire.getAll();
out.count = Array.isArray(all) ? all.length : 0;

const verts = (ln) => {
	const v = [];
	for (let i = 0; i + 1 < ln.length; i += 2) v.push([ln[i], ln[i + 1]]);
	return v;
};
const inside = (x, y) => x >= X1 && x <= X2 && y >= Y1 && y <= Y2;

for (const w of all) {
	let ln = null;
	try {
		ln = flat(w.getState_Line ? w.getState_Line() : null);
	} catch (e) {
		ln = null;
	}
	if (!ln || ln.length < 4) continue;
	const vs = verts(ln);
	const hits = vs.filter((p) => inside(p[0], p[1])).length;
	const keep = MATCH === 'all' ? hits === vs.length : hits > 0;
	if (!keep) continue;
	out.wires.push({
		id: w.getState_PrimitiveId ? w.getState_PrimitiveId() : null,
		net: w.getState_Net ? w.getState_Net() : null,
		line: ln
	});
}

out.region = { x1: X1, x2: X2, y1: Y1, y2: Y2, match: MATCH };
return out;
