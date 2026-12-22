/*
 * lib-resolve.js — Batch-resolve library device UUIDs for a list of keywords.
 *
 * Edit QUERIES below, then run:
 *   node <skill>/scripts/eda-exec.mjs <skill>/scripts/snippets/lib-resolve.js --out lib.json --unwrap
 *
 * Each result item is a ready-to-use component descriptor for sch_PrimitiveComponent.create():
 *   { libraryType: 'device', libraryUuid, uuid }
 */
const QUERIES = [
	'MP4560',
	'XL1509-5.0E1',
	'TPS5430',
	'MP2359',
	'MP1584EN',
	'LM2596S-5.0',
	'KT-0805R',
	'KT-0805G',
	'TS-1187A-B-A-B',
	'CL21C101JBANNNC',
	'CL21B102KBCNNNC',
	'CL21B103KBCNNNC',
	'CL21B224KBFNNNE',
	'CL21A476MQYNNNE',
	'0805W8F1001T5E',
	'0805W8F4701T5E',
	'0805W8J0105T5E',
	'PZ254V-11-02P',
	'SS54',
	'B340A',
	'MP2451',
	'LM5017',
];

const norm = (it) => ({
	queryName: it.name,
	libraryType: 'device',
	libraryUuid: it.libraryUuid,
	uuid: it.uuid,
	footprintName: it.footprintName,
});

const out = {};
for (const q of QUERIES) {
	let res = [];
	try {
		res = (await eda.lib_Device.search(q, undefined, undefined, undefined, 8, 1)) || [];
	} catch (e) {
		out[q] = { error: String(e && e.message ? e.message : e) };
		continue;
	}
	out[q] = res.map(norm);
}
return out;
