/*
 * sch-place-and-wire.js — reusable placement + stub-wiring pattern.
 *
 * This is the workhorse pattern used to build the 点火电路 board schematic:
 *   1) resolve devices by uuid into { libraryUuid, uuid } refs,
 *   2) create each component at an absolute coordinate,
 *   3) rename it with modify({ designator }) — LOWERCASE key, applied async,
 *   4) dump every pin coordinate,
 *   5) draw short named-net stub wires from each pin.
 *
 * KEY API FACTS (all learned empirically — do not "fix" these):
 *  - modify() takes lowercase keys: { designator: 'R14' }. getState_Designator()
 *    may still return 'U?' right after the call; re-read later.
 *  - libraryUuid must be the REAL library of the device. A wrong-but-plausible
 *    library uuid makes create() hang until the 30 s bridge timeout instead of
 *    failing fast. Get it from lib_Device.search() -> record.libraryUuid.
 *  - Wire coordinates are 0.01 inch (10 mil). Units: page A3 = 1655 x 1170.
 *  - create(pts, net) accepts a flat [x1,y1,x2,y2] or an array of segments
 *    [[x1,y1,x2,y2],[x2,y2,x3,y3]]. SEGMENTS MUST BE PURELY H/V — a diagonal
 *    segment throws "create failed!".
 *  - Two separate wires carrying the SAME net name merge into one net. That is
 *    how named stubs connect across the page without long routes.
 *  - An 0805 resistor at (x,y) rot 0 has pin2 = (x+20,y) and pin1 = (x-20,y).
 *    Capacitor orientation varies by device — always dump the pins.
 */
const out = { placed: [], wires: [] };

// --- EDIT these ------------------------------------------------------------
const PAGE_UUID = '02896e810e05af13';
const LIB = '0805d91dc0e34b27b1c4b0f7c9dd1b8a'; // common parts library

// [designator, deviceUuid, x, y]
const PARTS = [
	// ['R99', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 400, 400]
];

// [x1, y1, x2, y2, netName]  — H/V only
const WIRES = [
	// [390, 400, 370, 400, 'NET_A']
];
// ---------------------------------------------------------------------------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

if (PAGE_UUID) {
	await eda.dmt_EditorControl.openDocument(PAGE_UUID);
	await wait(500);
}

// existing designators (guards against duplicate placement on re-run)
const existing = new Set();
for (const c of await eda.sch_PrimitiveComponent.getAll('part')) {
	let d = null;
	try { d = c.getState_Designator(); } catch (e) { d = null; }
	if (d) existing.add(d);
}

for (const [des, devUuid, x, y] of PARTS) {
	if (existing.has(des)) {
		out.placed.push({ des, skipped: true, reason: 'already present' });
		continue;
	}
	const c = await eda.sch_PrimitiveComponent.create({ libraryUuid: LIB, uuid: devUuid }, x, y);
	const rec = { des, id: c.getState_PrimitiveId(), x, y, pins: [] };
	await eda.sch_PrimitiveComponent.modify(c, { designator: des }); // lowercase key
	await wait(150);
	try {
		for (const pin of await c.getAllPins()) {
			rec.pins.push({
				n: pin.getState_PinNumber ? pin.getState_PinNumber() : null,
				x: pin.getState_X(),
				y: pin.getState_Y()
			});
		}
	} catch (e) {
		rec.pinErr = String(e);
	}
	out.placed.push(rec);
}

for (const [x1, y1, x2, y2, net] of WIRES) {
	if (x1 !== x2 && y1 !== y2) {
		out.wires.push({ net, pts: [x1, y1, x2, y2], ok: false, err: 'diagonal rejected' });
		continue;
	}
	try {
		const w = await eda.sch_PrimitiveWire.create([x1, y1, x2, y2], net);
		out.wires.push({ net, pts: [x1, y1, x2, y2], ok: !!w, id: w ? w.getState_PrimitiveId() : null });
	} catch (e) {
		out.wires.push({ net, pts: [x1, y1, x2, y2], ok: false, err: String(e) });
	}
	await wait(120);
}

out.saved = await eda.sch_Document.save();
return out;
