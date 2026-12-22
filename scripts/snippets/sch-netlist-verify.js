/*
 * sch-netlist-verify.js — schematic electrical verification via netlist read-back.
 *
 * Returns: component count + designators, every net with its member pins,
 * floating pins (a pin whose net is empty), single-pin nets, DRC summary.
 *
 * WHY netlist read-back: sch_Net.* BETA APIs return empty, and
 * sch_PrimitiveWire.getState_Net() is empty for most segments. The only reliable
 * source of connectivity is the exported netlist file.
 *
 * IMPORTANT LIMITATIONS (learned the hard way):
 *  - getNetlistFile('net','EasyEDA') only works when the schematic has EXACTLY ONE
 *    page. With two or more pages it returns null. Keep the target page as the only
 *    page, or capture the netlist before adding pages.
 *  - netlist component keys are "gge1".."ggeN" ("Unique ID"), NOT the component uuid.
 *  - props.Designator is a PLAIN STRING (e.g. "R1"), not { value: 'R1' }.
 *  - EasyEDA upper-cases user net names in the export (adc_iout -> ADC_IOUT).
 *  - The bridge kills any request after 30 s, so keep this snippet lean: no
 *    primitive enumeration, no per-part getAllPins() loops.
 */
const out = { floating: [], singleNets: {}, nets: {}, comps: 0 };

// --- EDIT: page uuid. Get it from project-structure.js / dmt_EditorControl.
const PAGE_UUID = '02896e810e05af13';
const RUN_DRC = true;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

if (PAGE_UUID) {
	await eda.dmt_EditorControl.openDocument(PAGE_UUID);
	await wait(800);
}

// ---------- netlist ----------
let nl = null;
for (let i = 0; i < 3 && !nl; i++) {
	const f = await eda.sch_ManufactureData.getNetlistFile('net', 'EasyEDA');
	if (f) nl = JSON.parse(await f.text());
	else await wait(1500);
}
if (!nl) {
	return {
		error: 'netlist unavailable — the schematic probably has more than one page',
		hint: 'getNetlistFile() only works with exactly one page'
	};
}

const nets = {};
const des = [];
for (const uid of Object.keys(nl.components || {})) {
	const cp = nl.components[uid];
	const dv = cp.props && cp.props.Designator;
	// plain string in EasyEDA export, but tolerate the {value} shape
	const d = (typeof dv === 'string' ? dv : dv && dv.value) || uid;
	des.push(d);
	for (const k of Object.keys(cp.pinInfoMap || {})) {
		const pi = cp.pinInfoMap[k];
		if (!pi.net) {
			out.floating.push(d + '.' + pi.number + '(' + (pi.name || '') + ')');
			continue;
		}
		(nets[pi.net] = nets[pi.net] || []).push(d + '.' + pi.number);
	}
}

out.comps = des.length;
out.designators = des.sort();
out.netCount = Object.keys(nets).length;
for (const n of Object.keys(nets).sort()) out.nets[n] = nets[n].sort();
for (const n of Object.keys(nets)) if (nets[n].length < 2) out.singleNets[n] = nets[n];

// ---------- DRC ----------
if (RUN_DRC) {
	await wait(2000); // let the editor settle before asking for DRC
	try {
		// (strict, showUi, verbose). verbose=true gives details; EasyEDA may still
		// collapse to a category summary such as [{ type: 'warn', count: 18 }].
		out.drc = JSON.parse(JSON.stringify(await eda.sch_Drc.check(true, false, true)));
	} catch (e) {
		out.drc = 'ERR ' + String(e);
	}
}

return out;
