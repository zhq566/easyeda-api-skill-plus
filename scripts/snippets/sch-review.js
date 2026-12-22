/*
 * sch-review.js — Dump a full schematic netlist + component inventory for design review.
 *
 * Run with:
 *   node <skill>/scripts/eda-exec.mjs <skill>/scripts/snippets/sch-review.js --out review.json --unwrap
 *
 * Output shape:
 *   {
 *     project, doc,
 *     components: [{ des, value, device, footprint, supplier, supplierPart, mfr, mfrPart, description, inBom, inPcb, pins: [{ num, name, net }] }],
 *     nets: [{ name, nodes: ["R1.1", "U1.7(EN)"] }],
 *     netFlags: [{ ident, net, x, y, rotation }],
 *     floatingPins: ["U1.5(NC)"],
 *     drc: { passed, violations } | { error }
 *   }
 */
const project = await eda.dmt_Project.getCurrentProjectInfo();
const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();

const netlistFile = await eda.sch_ManufactureData.getNetlistFile('net', 'EasyEDA');
const nl = JSON.parse(await netlistFile.text());

const components = [];
const netMap = Object.create(null);
const floatingPins = [];

for (const uid of Object.keys(nl.components || {})) {
	const c = nl.components[uid];
	const p = c.props || {};
	const pins = [];
	const pinInfoMap = c.pinInfoMap || {};
	for (const key of Object.keys(pinInfoMap)) {
		const pi = pinInfoMap[key];
		const num = pi.number;
		const name = pi.name;
		const net = pi.net || '';
		pins.push({ num, name, net });
		if (!net) floatingPins.push(`${p.Designator}.${num}(${name})`);
		else {
			netMap[net] = netMap[net] || [];
			netMap[net].push(`${p.Designator}.${num}` + (name && name !== num ? `(${name})` : ''));
		}
	}
	components.push({
		des: p.Designator,
		value: p.Value,
		device: p.DeviceName,
		footprint: p.FootprintName,
		supplier: p.Supplier,
		supplierPart: p['Supplier Part'],
		mfr: p.Manufacturer,
		mfrPart: p['Manufacturer Part'],
		description: p.Description,
		inBom: p['Add into BOM'],
		inPcb: p['Convert to PCB'],
		pins,
	});
}

const nets = Object.keys(netMap)
	.sort()
	.map((name) => ({ name, nodes: netMap[name] }));

// Net flags (power/ground symbols, net labels) and stray pins on the active page
const prims = await eda.sch_PrimitiveComponent.getAll();
const netFlags = [];
for (const prim of prims) {
	const type = prim.getState_ComponentType();
	if (type !== 'netflag' && type !== 'netport' && type !== 'offPageConnector') continue;
	let net = '';
	try {
		net = prim.getState_Net() || '';
	} catch {
		net = '';
	}
	let pinNames = [];
	try {
		const ps = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(prim.getState_PrimitiveId())) || [];
		pinNames = ps.map((x) => `${x.pinNumber}:${x.pinName}`);
	} catch {
		pinNames = [];
	}
	netFlags.push({
		type,
		net,
		x: Math.round(prim.getState_X()),
		y: Math.round(prim.getState_Y()),
		rotation: prim.getState_Rotation(),
		pins: pinNames,
	});
}

let drc;
try {
	const violations = await eda.sch_Drc.check(true, false, true);
	drc = { passed: Array.isArray(violations) && violations.length === 0, violations };
} catch (e) {
	drc = { error: String(e && e.message ? e.message : e) };
}

return {
	project: project ? { name: project.friendlyName || project.name, uuid: project.uuid } : null,
	doc: doc ? { type: doc.documentType, uuid: doc.uuid } : null,
	components,
	nets,
	netFlags,
	floatingPins,
	drc,
};
