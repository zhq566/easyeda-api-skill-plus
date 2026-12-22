/*
 * fp-inspect.js — Inspect the footprint of a designator on the active schematic,
 * reporting pad count / pad numbers so thermal-pad coverage can be verified.
 *
 * Args are read from `arguments` when the runner supports it; otherwise edit DESIGNATOR.
 */
const DESIGNATOR = 'U1';

const comps = await eda.sch_PrimitiveComponent.getAll();
const target = comps.find((c) => c.getState_Designator && c.getState_Designator() === DESIGNATOR);
if (!target) return { error: `Designator not found: ${DESIGNATOR}` };

const fp = target.getState_Footprint();
if (!fp) return { error: `No footprint bound to ${DESIGNATOR}` };

const out = { designator: DESIGNATOR, footprintUuid: fp.uuid, libraryUuid: fp.libraryUuid, name: fp.name, attempts: [] };

const libs = [];
try {
	const list = await eda.lib_LibrariesList.getAllLibrariesList();
	for (const l of list || []) libs.push(l.uuid);
} catch (e) {
	out.attempts.push('listErr:' + String(e && e.message ? e.message : e));
}
libs.push(fp.libraryUuid);
libs.push('PCB_Lib');

for (const libUuid of libs) {
	if (!libUuid) continue;
	try {
		const item = await eda.lib_Footprint.get(fp.uuid, libUuid);
		if (!item) {
			out.attempts.push(`lib=${libUuid}: null`);
			continue;
		}
		out.attempts.push(`lib=${libUuid}: ok`);
		out.footprintName = item.name;
		out.description = item.description;
		out.keys = Object.keys(item);
		const detail = item.footprint || item.data || item.documentSource || null;
		if (typeof detail === 'string') {
			out.padNumbers = [];
			const re = /"number"\s*:\s*"([^"]+)"/g;
			let m;
			while ((m = re.exec(detail)) !== null) out.padNumbers.push(m[1]);
			out.sourceLength = detail.length;
		} else if (detail) {
			out.detailKeys = Object.keys(detail);
		}
		break;
	} catch (e) {
		out.attempts.push(`lib=${libUuid}: err ${String((e && e.message) || e)}`);
	}
}

return out;
