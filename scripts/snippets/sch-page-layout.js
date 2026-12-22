/*
 * sch-page-layout.js — List every schematic primitive on the active page grouped by type,
 * including wire net names and text/label objects. Useful to distinguish net labels,
 * net ports, and off-page connectors when reviewing a CBB / multi-sheet design.
 */
const prims = await eda.sch_PrimitiveComponent.getAll();
const byType = {};
for (const p of prims) {
	const t = p.getState_ComponentType();
	byType[t] = (byType[t] || 0) + 1;
}

const wires = (await eda.sch_PrimitiveWire.getAll()) || [];
const wireInfo = wires.map((w) => {
	let net = '';
	try {
		net = w.getState_Net ? w.getState_Net() : '';
	} catch {
		net = '';
	}
	const pts = w.getState_Points ? w.getState_Points() : null;
	return { net, points: pts };
});

const texts = [];
try {
	const raw = await eda.sch_PrimitiveText.getAll();
	for (const t of raw) {
		texts.push({
			text: t.getState_Text ? t.getState_Text() : null,
			x: t.getState_X ? Math.round(t.getState_X()) : null,
			y: t.getState_Y ? Math.round(t.getState_Y()) : null,
		});
	}
} catch (e) {
	texts.push({ error: String(e && e.message ? e.message : e) });
}

return { byType, componentCount: prims.length, wireCount: wires.length, wires: wireInfo, texts };
