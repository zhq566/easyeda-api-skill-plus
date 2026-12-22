/*
 * sch-graph-dump.js — dump the COMPLETE drawing geometry: every wire polyline
 * (primitive id + vertex list) and every component pin position.
 *
 * PURPOSE
 *   This is the input to `scripts/sch-stub-plan.js`, an OFFLINE solver that
 *   decides whether a short "naming stub" can be drawn from a pin without
 *   crossing / overlapping any existing wire. Netlist export tells you WHAT is
 *   connected; this tells you WHERE everything is. You need both before adding
 *   a stub that is meant to rename an auto-named net ($1Nx).
 *
 * WHY NOT read the netlist for this
 *   The netlist has no coordinates, and `sch_PrimitiveWire.getState_Net()` is
 *   empty for most segments, so geometry must come from getState_Line().
 *
 * NOTES
 *   - `getState_Line()` may return a flat [x1,y1,x2,y2,...] or a nested
 *     [[x1,y1],[x2,y2],...] array depending on version; `flat()` normalises it.
 *   - Pins are read with getState_PinNumber() / getState_PinName(). The
 *     similarly-named getState_Number() / getState_Name() return undefined.
 *   - Keep the run lean: this enumerates every wire and every pin, so on a
 *     50+ part schematic it produces ~35 KB. Still well inside the 30 s cap,
 *     but do not add getAllPins() to anything else in the same snippet.
 *
 * Usage:
 *   node scripts/eda-exec.mjs scripts/snippets/sch-graph-dump.js --out graph.json --unwrap
 *   node scripts/sch-stub-plan.js graph.json
 */
const out = { page: '', wires: [], pins: [] };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- EDIT: leave empty to use whatever page is already open.
const PAGE_UUID = '02896e810e05af13';

const flat = (v) => {
	if (!Array.isArray(v)) return [];
	if (v.length && Array.isArray(v[0])) return v.flatMap((s) => s);
	return v.slice();
};
const safe = (fn, dflt) => { try { const v = fn(); return v === undefined ? dflt : v; } catch (e) { return dflt; } };

if (PAGE_UUID) {
	await eda.dmt_EditorControl.openDocument(PAGE_UUID);
	await wait(600);
}
out.page = PAGE_UUID;

for (const w of await eda.sch_PrimitiveWire.getAll()) {
	const ln = safe(() => flat(w.getState_Line()), null);
	if (!ln || ln.length < 4) continue;
	out.wires.push({ id: safe(() => w.getState_PrimitiveId(), ''), line: ln });
}

for (const c of await eda.sch_PrimitiveComponent.getAll('part')) {
	const d = safe(() => c.getState_Designator(), '') || '';
	const rec = { d: d, pins: [] };
	for (const p of await c.getAllPins()) {
		rec.pins.push({
			n: safe(() => p.getState_PinNumber(), ''),
			name: safe(() => p.getState_PinName(), ''),
			x: safe(() => p.getState_X(), null),
			y: safe(() => p.getState_Y(), null)
		});
	}
	if (rec.pins.length) out.pins.push(rec);
}

return out;
